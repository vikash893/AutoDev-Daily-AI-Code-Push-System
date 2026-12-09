import {
  AppError,
  decryptSecret,
  encryptSecret,
  ForbiddenError,
  maskSecret,
  NotFoundError,
  PROTECTED_BRANCHES,
  sha256Hex,
  ValidationError,
} from "@autodev/shared";
import { getEnv } from "../config/env.js";
import {
  ConnectedAccount,
  GitHubConnection,
  Repository,
} from "../models/index.js";
import { logActivity } from "./audit.service.js";
import {
  cacheDelPrefix,
  cacheGetJson,
  cacheSetJson,
  invalidateUserCaches,
} from "./cache.service.js";

const GITHUB_API_BASE = "https://api.github.com";

function encodeGitPath(value) {
  return String(value || "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function githubFetch(pathOrUrl, token, options = {}) {
  const url = pathOrUrl.startsWith("http")
    ? pathOrUrl
    : `${GITHUB_API_BASE}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 25000);
  try {
    const response = await fetch(url, {
      method: options.method || "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "AutoDev-Autonomous-Platform",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }

    if (!response.ok) {
      const msg =
        data?.message || `GitHub API returned status ${response.status}`;
      throw new AppError(
        msg,
        response.status === 401 ? 401 : response.status === 404 ? 404 : 502,
        "GITHUB_API_ERROR",
      );
    }

    return { data, headers: response.headers, status: response.status };
  } finally {
    clearTimeout(timer);
  }
}

export async function getDecryptedGitHubToken(userId) {
  const env = getEnv();
  const connection = await GitHubConnection.findOne({
    userId,
    status: "connected",
  }).select("+encryptedAccessToken");

  if (!connection || !connection.encryptedAccessToken) {
    throw new ValidationError(
      "GitHub account is not connected. Connect your GitHub account in Repositories or Settings first.",
    );
  }

  return {
    token: decryptSecret(connection.encryptedAccessToken, env.encryptionKey),
    connection,
  };
}

export async function connectGitHubWithToken({
  userId,
  accessToken,
  ipAddress = "",
}) {
  const env = getEnv();
  const trimmed = accessToken.trim();

  const { data: ghUser, headers } = await githubFetch("/user", trimmed);
  const scopesHeader = headers.get("x-oauth-scopes") || "";
  const scopes = scopesHeader
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const encryptedToken = encryptSecret(trimmed, env.encryptionKey);
  const githubId = String(ghUser.id);

  const connection = await GitHubConnection.findOneAndUpdate(
    { userId },
    {
      userId,
      githubUserId: githubId,
      username: ghUser.login,
      displayName: ghUser.name || ghUser.login,
      avatarUrl: ghUser.avatar_url || "",
      profileUrl: ghUser.html_url || `https://github.com/${ghUser.login}`,
      encryptedAccessToken: encryptedToken,
      tokenHint: maskSecret(trimmed),
      scopes: scopes.length ? scopes : ["fine-grained-token"],
      authMethod: "pat",
      status: "connected",
    },
    { upsert: true, returnDocument: "after" },
  );

  await ConnectedAccount.findOneAndUpdate(
    { provider: "github", providerAccountId: githubId },
    {
      userId,
      provider: "github",
      providerAccountId: githubId,
      email: ghUser.email || "",
      username: ghUser.login,
      displayName: ghUser.name || ghUser.login,
      avatarUrl: ghUser.avatar_url || "",
      encryptedAccessToken: encryptedToken,
      scopes,
      linkedAt: new Date(),
    },
    { upsert: true },
  );

  await logActivity({
    userId,
    action: "GITHUB_CONNECTED_PAT",
    category: "github",
    entityType: "github_connection",
    entityId: ghUser.login,
    description: `Connected GitHub account @${ghUser.login} via Access Token`,
    ipAddress,
  });

  // Immediately sync repositories upon connecting
  const synced = await syncUserRepositories(userId);
  return {
    connection: {
      status: connection.status,
      username: connection.username,
      displayName: connection.displayName,
      avatarUrl: connection.avatarUrl,
      profileUrl: connection.profileUrl,
      tokenHint: connection.tokenHint,
      scopes: connection.scopes,
      authMethod: connection.authMethod,
    },
    repositoriesCount: synced.length,
  };
}

export async function disconnectGitHubAccount({ userId, ipAddress = "" }) {
  const connection = await GitHubConnection.findOneAndDelete({ userId });
  await logActivity({
    userId,
    action: "GITHUB_DISCONNECTED",
    category: "github",
    entityType: "github_connection",
    entityId: connection?.username || "",
    description: "Disconnected GitHub integration",
    ipAddress,
  });
  return { disconnected: true };
}

export async function syncUserRepositories(userId) {
  const { token, connection } = await getDecryptedGitHubToken(userId);
  const allGithubRepos = [];
  for (let page = 1; page <= 3; page += 1) {
    const { data } = await githubFetch(
      `/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`,
      token,
    );
    if (!Array.isArray(data) || !data.length) break;
    allGithubRepos.push(...data);
    if (data.length < 100) break;
  }

  const existingRepos = await Repository.find({ userId }).lean();
  const existingMap = new Map(
    existingRepos.map((r) => [String(r.githubRepoId), r]),
  );

  const bulkOps = allGithubRepos.map((ghRepo) => {
    const repoIdStr = String(ghRepo.id);
    const prev = existingMap.get(repoIdStr);
    const defaultBranch = ghRepo.default_branch || "main";
    return {
      updateOne: {
        filter: { userId, githubRepoId: repoIdStr },
        update: {
          $set: {
            name: ghRepo.name,
            fullName: ghRepo.full_name,
            owner: ghRepo.owner?.login || ghRepo.full_name.split("/")[0],
            description: ghRepo.description || "",
            language: ghRepo.language || null,
            visibility: ghRepo.private ? "private" : "public",
            private: Boolean(ghRepo.private),
            defaultBranch,
            selectedBranch: prev?.selectedBranch || defaultBranch,
            htmlUrl: ghRepo.html_url,
            cloneUrl: ghRepo.clone_url,
            isConnected: prev ? prev.isConnected : true,
            isSelected: prev ? prev.isSelected : false,
            active: prev ? prev.active : true,
            metadata: {
              stargazersCount: ghRepo.stargazers_count || 0,
              forksCount: ghRepo.forks_count || 0,
              openIssuesCount: ghRepo.open_issues_count || 0,
              sizeKb: ghRepo.size || 0,
              topics: Array.isArray(ghRepo.topics) ? ghRepo.topics : [],
              permissions: {
                admin: Boolean(ghRepo.permissions?.admin),
                push: ghRepo.permissions?.push ?? true,
                pull: ghRepo.permissions?.pull ?? true,
              },
            },
            repoUpdatedAt: ghRepo.pushed_at || ghRepo.updated_at || new Date(),
            lastSyncedAt: new Date(),
          },
        },
        upsert: true,
      },
    };
  });

  if (bulkOps.length) {
    await Repository.bulkWrite(bulkOps);
  }

  connection.lastSyncedAt = new Date();
  await connection.save();
  await invalidateUserCaches(userId);

  return Repository.find({ userId }).sort({ isSelected: -1, repoUpdatedAt: -1 }).lean();
}

export async function getOwnedRepository(userId, repositoryId) {
  const repo = await Repository.findOne({ _id: repositoryId, userId });
  if (!repo) {
    throw new NotFoundError("Repository not found or access denied");
  }
  return repo;
}

export async function listRepositoryBranches(
  userId,
  repositoryId,
  { bypassCache = false } = {},
) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const cacheKey = `github:${userId}:${repo._id}:branches`;
  if (!bypassCache) {
    const cached = await cacheGetJson(cacheKey);
    if (cached) return cached;
  }

  const { token } = await getDecryptedGitHubToken(userId);
  const { data } = await githubFetch(
    `/repos/${repo.owner}/${repo.name}/branches?per_page=100`,
    token,
  );
  const mapped = (Array.isArray(data) ? data : []).map((branch) => ({
    name: branch.name,
    commitSha: branch.commit?.sha || "",
    protected: Boolean(branch.protected),
    isDefault: branch.name === repo.defaultBranch,
  }));
  await cacheSetJson(cacheKey, mapped, 60);
  return mapped;
}

export async function getRepositoryTree(
  userId,
  repositoryId,
  branchOverride,
  { bypassCache = false } = {},
) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const { token } = await getDecryptedGitHubToken(userId);
  const branch = branchOverride || repo.selectedBranch || repo.defaultBranch;
  const cacheKey = `github:${userId}:${repo._id}:tree:${branch}`;

  if (!bypassCache) {
    const cached = await cacheGetJson(cacheKey);
    if (cached) return cached;
  }

  try {
    const { data: branchData } = await githubFetch(
      `/repos/${repo.owner}/${repo.name}/branches/${encodeGitPath(branch)}`,
      token,
    );
    const commitSha = branchData?.commit?.sha || branch;
    const { data: treeData } = await githubFetch(
      `/repos/${repo.owner}/${repo.name}/git/trees/${commitSha}?recursive=1`,
      token,
    );
    const result = {
      branch,
      commitSha,
      truncated: Boolean(treeData?.truncated),
      tree: (treeData?.tree || []).map((item) => ({
        path: item.path,
        type: item.type, // 'blob' or 'tree'
        size: item.size || 0,
        sha: item.sha,
      })),
    };
    await cacheSetJson(cacheKey, result, 60);
    return result;
  } catch (error) {
    // Handle completely empty GitHub repository gracefully
    if (error.statusCode === 404 || String(error.message).includes("empty")) {
      return { branch, commitSha: "", truncated: false, tree: [] };
    }
    throw error;
  }
}

export async function getRepositoryFileContent(
  userId,
  repositoryId,
  filePath,
  refOverride,
) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const { token } = await getDecryptedGitHubToken(userId);
  const ref = refOverride || repo.selectedBranch || repo.defaultBranch;
  const cleanPath = String(filePath || "").replace(/^\/+/, "");
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const { data } = await githubFetch(
    `/repos/${repo.owner}/${repo.name}/contents/${encodeGitPath(cleanPath)}${query}`,
    token,
  );

  if (Array.isArray(data)) {
    return {
      type: "dir",
      path: cleanPath,
      entries: data.map((entry) => ({
        name: entry.name,
        path: entry.path,
        type: entry.type,
        size: entry.size || 0,
        sha: entry.sha,
      })),
    };
  }

  const content =
    data.encoding === "base64" && data.content
      ? Buffer.from(data.content, "base64").toString("utf8")
      : data.content || "";

  return {
    type: "file",
    name: data.name,
    path: data.path,
    size: data.size || 0,
    sha: data.sha,
    sha256: sha256Hex(content),
    content,
  };
}

export async function listRepositoryCommits(
  userId,
  repositoryId,
  { branch, path: filePath, page = 1, perPage = 20 } = {},
) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const { token } = await getDecryptedGitHubToken(userId);
  const sha = branch || repo.selectedBranch || repo.defaultBranch;
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safePerPage = Math.min(50, Math.max(1, Number.parseInt(perPage, 10) || 20));
  const params = new URLSearchParams({
    sha,
    page: String(safePage),
    per_page: String(safePerPage),
  });
  if (filePath) params.set("path", filePath);

  try {
    const { data } = await githubFetch(
      `/repos/${repo.owner}/${repo.name}/commits?${params.toString()}`,
      token,
    );
    return (Array.isArray(data) ? data : []).map((item) => ({
      sha: item.sha,
      message: item.commit?.message || "",
      authorName: item.commit?.author?.name || item.author?.login || "Unknown",
      authorAvatar: item.author?.avatar_url || "",
      date: item.commit?.author?.date || null,
      htmlUrl: item.html_url,
    }));
  } catch (error) {
    if (error.statusCode === 409 || String(error.message).includes("empty")) {
      return [];
    }
    throw error;
  }
}

export async function deliverChangesToGitHub({
  userId,
  repository,
  task,
  execution,
  generatedChange,
  options,
}) {
  const {
    mode = "draft_pr",
    targetBranch,
    baseBranch: requestedBaseBranch,
    commitMessage,
    prTitle,
    allowMainPush = false,
  } = options;

  const baseBranch =
    requestedBaseBranch ||
    execution.baseBranch ||
    repository.selectedBranch ||
    repository.defaultBranch ||
    "main";
  const cleanTargetBranch = targetBranch.trim();

  const isProtectedTarget =
    PROTECTED_BRANCHES.includes(cleanTargetBranch.toLowerCase()) ||
    cleanTargetBranch === repository.defaultBranch;

  if (mode === "branch_push" && isProtectedTarget && !allowMainPush) {
    throw new ForbiddenError(
      `Direct push to protected branch "${cleanTargetBranch}" is blocked by safety controls. Select a task branch, create a Pull Request, or explicitly authorize main branch push.`,
    );
  }

  if (
    (mode === "draft_pr" || mode === "pr") &&
    cleanTargetBranch === baseBranch
  ) {
    throw new ValidationError(
      `Pull Request head branch ("${cleanTargetBranch}") must be different from base branch ("${baseBranch}").`,
    );
  }

  if (!generatedChange?.files?.length) {
    throw new ValidationError("No generated file changes found to deliver");
  }

  const { token } = await getDecryptedGitHubToken(userId);
  const owner = repository.owner;
  const repoName = repository.name;

  // 1. Resolve base branch ref -> base commit -> base tree
  const { data: baseRef } = await githubFetch(
    `/repos/${owner}/${repoName}/git/ref/heads/${encodeGitPath(baseBranch)}`,
    token,
  );
  const baseCommitSha = baseRef.object.sha;

  // 2. Ensure target branch exists (or fetch its current head if pushing to existing branch)
  let parentCommitSha = baseCommitSha;
  let targetBranchExists = false;
  try {
    const { data: existingTargetRef } = await githubFetch(
      `/repos/${owner}/${repoName}/git/ref/heads/${encodeGitPath(cleanTargetBranch)}`,
      token,
    );
    targetBranchExists = true;
    parentCommitSha = existingTargetRef.object.sha;
  } catch (err) {
    if (err.statusCode !== 404) throw err;
  }

  if (!targetBranchExists) {
    await githubFetch(`/repos/${owner}/${repoName}/git/refs`, token, {
      method: "POST",
      body: {
        ref: `refs/heads/${cleanTargetBranch}`,
        sha: baseCommitSha,
      },
    });
    parentCommitSha = baseCommitSha;
  }

  // 3. Conflict check against target branch files so unrelated user changes are NEVER overwritten
  for (const file of generatedChange.files) {
    if (file.originalBlobSha) {
      try {
        const { data: remoteFile } = await githubFetch(
          `/repos/${owner}/${repoName}/contents/${encodeGitPath(file.path)}?ref=${encodeURIComponent(cleanTargetBranch)}`,
          token,
        );
        if (
          remoteFile?.sha &&
          file.originalBlobSha &&
          remoteFile.sha !== file.originalBlobSha
        ) {
          throw new AppError(
            `Safety guard blocked overwrite: "${file.path}" was modified on GitHub since the task analyzed the repository. Re-run the task to merge against the latest commit.`,
            409,
            "REMOTE_FILE_CONFLICT",
          );
        }
      } catch (err) {
        if (err.code === "REMOTE_FILE_CONFLICT") throw err;
      }
    }
  }

  // 4. Fetch parent commit to get base_tree SHA
  const { data: parentCommit } = await githubFetch(
    `/repos/${owner}/${repoName}/git/commits/${parentCommitSha}`,
    token,
  );
  const baseTreeSha = parentCommit.tree.sha;

  // 5. Create UTF-8 blobs for every modified/created file
  const treeItems = [];
  for (const file of generatedChange.files) {
    const { data: blob } = await githubFetch(
      `/repos/${owner}/${repoName}/git/blobs`,
      token,
      {
        method: "POST",
        body: {
          content: file.newContent,
          encoding: "utf-8",
        },
      },
    );
    treeItems.push({
      path: file.path,
      mode: "100644",
      type: "blob",
      sha: blob.sha,
    });
  }

  // 6. Create new Git Tree
  const { data: newTree } = await githubFetch(
    `/repos/${owner}/${repoName}/git/trees`,
    token,
    {
      method: "POST",
      body: {
        base_tree: baseTreeSha,
        tree: treeItems,
      },
    },
  );

  // 7. Create atomic Git Commit
  const finalCommitMessage =
    commitMessage ||
    execution.finalSummary?.commitMessage ||
    `feat(autodev): ${task.title}`;

  const { data: newCommit } = await githubFetch(
    `/repos/${owner}/${repoName}/git/commits`,
    token,
    {
      method: "POST",
      body: {
        message: finalCommitMessage,
        tree: newTree.sha,
        parents: [parentCommitSha],
      },
    },
  );

  // 8. Advance target branch ref atomically (non-force!)
  await githubFetch(
    `/repos/${owner}/${repoName}/git/refs/heads/${encodeGitPath(cleanTargetBranch)}`,
    token,
    {
      method: "PATCH",
      body: {
        sha: newCommit.sha,
        force: false,
      },
    },
  );

  let pullRequest = null;
  if (mode === "draft_pr" || mode === "pr") {
    // Check if an open PR already exists for head -> base
    const { data: existingPrs } = await githubFetch(
      `/repos/${owner}/${repoName}/pulls?state=open&head=${encodeURIComponent(`${owner}:${cleanTargetBranch}`)}&base=${encodeURIComponent(baseBranch)}`,
      token,
    );

    if (Array.isArray(existingPrs) && existingPrs[0]) {
      pullRequest = {
        number: existingPrs[0].number,
        url: existingPrs[0].html_url,
        existing: true,
      };
    } else {
      const prBody = [
        "## Autonomous Implementation Summary",
        execution.finalSummary?.explanation || generatedChange.summary,
        "",
        ...(execution.finalSummary?.highlights?.length
          ? [
              "### Key Highlights",
              ...execution.finalSummary.highlights.map((h) => `- ${h}`),
              "",
            ]
          : []),
        "### Modified Files",
        ...generatedChange.files.map(
          (f) => `- \`${f.path}\` (${f.action}, +${f.additions}/-${f.deletions})`,
        ),
        "",
        "---",
        `*Prepared, reviewed, and sandbox-verified by AutoDev Autonomous Platform (Execution \`${execution._id}\`).*`,
      ].join("\n");

      const { data: createdPr } = await githubFetch(
        `/repos/${owner}/${repoName}/pulls`,
        token,
        {
          method: "POST",
          body: {
            title:
              prTitle ||
              execution.finalSummary?.prTitle ||
              `AutoDev: ${task.title}`,
            head: cleanTargetBranch,
            base: baseBranch,
            body: prBody,
            draft: mode === "draft_pr",
          },
        },
      );
      pullRequest = {
        number: createdPr.number,
        url: createdPr.html_url,
        existing: false,
      };
    }
  }

  await cacheDelPrefix(`github:${userId}:${repository._id}`);
  await invalidateUserCaches(userId);

  return {
    mode,
    targetBranch: cleanTargetBranch,
    baseBranch,
    commitSha: newCommit.sha,
    commitUrl:
      newCommit.html_url ||
      `${repository.htmlUrl}/commit/${newCommit.sha}`,
    pullRequest,
  };
}
