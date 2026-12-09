import { Octokit } from "@octokit/rest";
import { Notification } from "../models/Notification.js";
import { Project } from "../models/Project.js";
import { Task } from "../models/Task.js";
import { User } from "../models/User.js";
import { HttpError } from "../utils/http-error.js";
import { decryptToken, encryptToken } from "../utils/tokens.js";

function octokit(token) {
  return new Octokit({ auth: token });
}

export async function connectGithub(userId, token, projectId) {
  const project = projectId
    ? await Project.findOne({ _id: projectId, ownerId: userId }).select("+encryptedGithubToken")
    : null;
  if (projectId && !project) throw new HttpError(404, "Project not found");
  let identity;
  try {
    const client = octokit(token);
    const [{ data: account }, repos] = await Promise.all([
      client.users.getAuthenticated(),
      client.paginate(client.repos.listForAuthenticatedUser, { per_page: 100, sort: "updated" }),
    ]);
    identity = { login: account.login, repos: repos.map(repoSummary) };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      throw new HttpError(400, "GitHub token is invalid or does not have repository access");
    }
    throw new HttpError(502, "GitHub API is unavailable");
  }
  await User.updateOne(
    { _id: userId },
    { $set: { encryptedGithubToken: encryptToken(token), githubLogin: identity.login || "" } },
  );
  if (project) {
    project.encryptedGithubToken = encryptToken(token);
    await project.save();
  }
  return identity;
}

function repoSummary(repo) {
  return {
    id: repo.id,
    name: repo.name,
    fullName: repo.full_name,
    owner: repo.owner.login,
    private: repo.private,
    defaultBranch: repo.default_branch,
    htmlUrl: repo.html_url,
  };
}

export async function getUserGithubToken(userId) {
  const user = await User.findById(userId).select("+encryptedGithubToken");
  if (!user?.encryptedGithubToken) throw new HttpError(400, "Connect a GitHub account first");
  return decryptToken(user.encryptedGithubToken);
}

export async function listRepositories(userId) {
  const token = await getUserGithubToken(userId);
  try {
    const client = octokit(token);
    const data = await client.paginate(
      client.repos.listForAuthenticatedUser,
      { per_page: 100, sort: "updated" },
    );
    return data.map(repoSummary);
  } catch {
    throw new HttpError(502, "Unable to retrieve GitHub repositories");
  }
}

export async function projectGithubClient(project) {
  if (!project.encryptedGithubToken) throw new HttpError(400, "No GitHub token is connected to this project");
  return octokit(decryptToken(project.encryptedGithubToken));
}

export async function validateRepository(userId, owner, repo, suppliedToken) {
  let token = suppliedToken;
  if (!token) token = await getUserGithubToken(userId);
  try {
    const { data } = await octokit(token).repos.get({ owner, repo });
    return { token, defaultBranch: data.default_branch };
  } catch (error) {
    if (error.status === 401 || error.status === 403 || error.status === 404) {
      throw new HttpError(400, "Repository is unavailable to the connected GitHub account");
    }
    throw new HttpError(502, "GitHub API is unavailable");
  }
}

export async function listBranches(project, owner, repo) {
  const client = await projectGithubClient(project);
  try {
    const data = await client.paginate(client.repos.listBranches, { owner, repo, per_page: 100 });
    return data.map(({ name, protected: isProtected }) => ({ name, protected: isProtected }));
  } catch {
    throw new HttpError(502, "Unable to retrieve GitHub branches");
  }
}

async function resolveProjectTokenForService(project) {
  if (project.encryptedGithubToken) return decryptToken(project.encryptedGithubToken);
  const fullProject = await Project.findById(project.id).select("+encryptedGithubToken");
  if (fullProject?.encryptedGithubToken) return decryptToken(fullProject.encryptedGithubToken);
  return getUserGithubToken(project.ownerId);
}

/**
 * Commits or updates `tasks.json` in the target GitHub repository on `project.baseBranch`.
 */
export async function syncTasksJsonToRepo(project, tasks) {
  const token = await resolveProjectTokenForService(project);
  const client = octokit(token);
  const owner = project.repoOwner;
  const repo = project.repoName;
  const branch = project.baseBranch || "main";
  const filePath = project.tasksPath || "tasks.json";

  const payload = {
    project: project.projectName,
    conventions: project.conventions || "",
    tasks: tasks.map((t) => ({
      id: t.taskId,
      title: t.title,
      description: t.description,
      acceptance: t.acceptance,
      priority: t.priority,
      dependsOn: t.dependsOn || [],
      filesHint: t.filesHint || [],
      status: String(t.status || "todo").toUpperCase(),
      ...(t.scheduledAt ? { scheduledAt: new Date(t.scheduledAt).toISOString() } : {}),
      ...(t.dayNumber ? { dayNumber: t.dayNumber } : {}),
      ...(t.prNumber ? { prNumber: t.prNumber } : {}),
      ...(t.prUrl ? { prUrl: t.prUrl } : {}),
    })),
  };

  let existingSha;
  try {
    const existing = await client.repos.getContent({ owner, repo, path: filePath, ref: branch });
    if (!Array.isArray(existing.data) && existing.data?.sha) {
      existingSha = existing.data.sha;
    }
  } catch (err) {
    if (err?.status !== 404) {
      throw new HttpError(502, `Unable to read ${filePath} from GitHub`);
    }
  }

  try {
    const contentBase64 = Buffer.from(JSON.stringify(payload, null, 2) + "\n", "utf8").toString("base64");
    const res = await client.repos.createOrUpdateFileContents({
      owner,
      repo,
      path: filePath,
      branch,
      message: `chore(autodev): sync ${filePath}`,
      content: contentBase64,
      ...(existingSha ? { sha: existingSha } : {}),
    });
    return {
      path: filePath,
      branch,
      commitSha: res.data?.commit?.sha || "",
    };
  } catch (err) {
    if (err?.status === 401 || err?.status === 403) {
      throw new HttpError(400, "GitHub token lacks write permissions to commit tasks.json");
    }
    throw new HttpError(502, `Failed to sync ${filePath} to GitHub`);
  }
}

/**
 * Polls open PRs on GitHub for `in_review` tasks and reconciles merged/closed states.
 */
export async function syncProjectPullRequests(project) {
  const token = await resolveProjectTokenForService(project);
  const client = octokit(token);
  const inReviewTasks = await Task.find({
    projectId: project.id,
    status: "in_review",
    prNumber: { $exists: true, $ne: null },
  });

  const updated = [];
  for (const task of inReviewTasks) {
    try {
      const { data: pr } = await client.pulls.get({
        owner: project.repoOwner,
        repo: project.repoName,
        pull_number: task.prNumber,
      });

      if (pr.merged) {
        task.status = "done";
        task.prUrl = pr.html_url || task.prUrl;
        await task.save();
        updated.push({ taskId: task.taskId, status: "done", prNumber: task.prNumber });
        await Notification.create({
          userId: project.ownerId,
          projectId: project.id,
          type: "pr_merged",
          title: `PR #${task.prNumber} merged`,
          message: `Task ${task.taskId} ("${task.title}") marked DONE after PR merge.`,
          prUrl: task.prUrl,
        });
      } else if (pr.state === "closed") {
        task.status = "todo";
        await task.save();
        updated.push({ taskId: task.taskId, status: "todo", prNumber: task.prNumber });
      }
    } catch {
      // Skip individual PR fetch errors without aborting remaining tasks
    }
  }

  return { checked: inReviewTasks.length, updated };
}
