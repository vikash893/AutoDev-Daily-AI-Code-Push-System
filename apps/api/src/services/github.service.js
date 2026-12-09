import { Octokit } from "@octokit/rest";
import { User } from "../models/User.js";
import { Project } from "../models/Project.js";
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
  await User.updateOne({ _id: userId }, { $set: { encryptedGithubToken: encryptToken(token) } });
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
