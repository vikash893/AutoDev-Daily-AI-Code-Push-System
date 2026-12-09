import fs from "node:fs/promises";
import path from "node:path";
import { simpleGit } from "simple-git";
import { ErrorCodes, WorkerError } from "../errors.js";
import { redact } from "../safety/redact.js";

/**
 * Sanitizes a path segment so it cannot escape its parent directory.
 * @param {string} raw
 */
function sanitizeSegment(raw) {
  const cleaned = String(raw || "default")
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/\.{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return cleaned || "workspace";
}

/**
 * Resolves an isolated workspace directory inside `workspaceRoot` with strict traversal checks.
 * @param {string} workspaceRoot
 * @param {string} projectId
 * @param {string} runId
 */
export function resolveWorkspacePath(workspaceRoot, projectId, runId) {
  const rootResolved = path.resolve(workspaceRoot);
  const projectSeg = sanitizeSegment(projectId);
  const runSeg = sanitizeSegment(runId);
  const targetResolved = path.resolve(rootResolved, projectSeg, runSeg);

  const rel = path.relative(rootResolved, targetResolved);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new WorkerError(ErrorCodes.VALIDATION_ERROR, "Workspace path traversal attempt blocked", {
      details: { workspaceRoot: rootResolved },
    });
  }

  return targetResolved;
}

/**
 * Strips any embedded userinfo (username/token) from a repository URL.
 * Supports local paths (for tests) and https/http/ssh URLs.
 * @param {string} repoUrl
 */
export function stripUrlCredentials(repoUrl) {
  if (!repoUrl || typeof repoUrl !== "string") {
    throw new WorkerError(ErrorCodes.REPO_NOT_FOUND, "Repository URL is required");
  }
  const trimmed = repoUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      parsed.username = "";
      parsed.password = "";
      return parsed.toString();
    } catch (err) {
      throw new WorkerError(ErrorCodes.REPO_CLONE_ERROR, "Invalid repository URL", { cause: err });
    }
  }
  return trimmed;
}

export const ALLOWED_GIT_ENV_VARS = [
  "GIT_TERMINAL_PROMPT",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_KEY_0",
  "GIT_CONFIG_VALUE_0",
];

/**
 * Builds secure process environment overrides for Git authentication without embedding
 * tokens into remote URLs or writing them to `.git/config`.
 * Uses GIT_CONFIG_COUNT / GIT_CONFIG_KEY_0 / GIT_CONFIG_VALUE_0 (supported in Git >= 2.31).
 * @param {string} cleanRepoUrl
 * @param {string} [githubToken]
 */
export function buildGitAuthEnv(cleanRepoUrl, githubToken) {
  const env = {
    GIT_TERMINAL_PROMPT: "0",
  };

  if (githubToken && /^https?:\/\//i.test(cleanRepoUrl)) {
    const parsed = new URL(cleanRepoUrl);
    const originPrefix = `${parsed.protocol}//${parsed.host}/`;
    const basicCreds = Buffer.from(`x-access-token:${githubToken}`, "utf8").toString("base64");
    env.GIT_CONFIG_COUNT = "1";
    env.GIT_CONFIG_KEY_0 = `http.${originPrefix}.extraheader`;
    env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${basicCreds}`;
  }

  return env;
}

/**
 * Instantiates simple-git with explicit environment allowlist for secure credential passing.
 */
export function createAuthenticatedGit(baseDir, authEnv = {}, gitFactory = simpleGit) {
  return gitFactory({
    baseDir,
    allowEnvironment: ALLOWED_GIT_ENV_VARS,
  }).env(authEnv);
}

function classifyGitError(err, cleanRepoUrl, githubToken) {
  const rawMessage = err?.message || String(err);
  const safeMessage = String(redact(rawMessage, githubToken ? [githubToken] : []));
  const lower = safeMessage.toLowerCase();

  if (lower.includes("authentication failed") || lower.includes("could not read username") || lower.includes("403")) {
    return new WorkerError(ErrorCodes.GITHUB_AUTH_ERROR, `Git authentication failed for ${cleanRepoUrl}: ${safeMessage}`, {
      retryable: false,
      cause: err,
    });
  }

  if (lower.includes("repository not found") || lower.includes("does not appear to be a git repository") || lower.includes("not found")) {
    return new WorkerError(ErrorCodes.REPO_NOT_FOUND, `Repository not found (${cleanRepoUrl}): ${safeMessage}`, {
      retryable: false,
      cause: err,
    });
  }

  return new WorkerError(ErrorCodes.REPO_CLONE_ERROR, `Git operation failed for ${cleanRepoUrl}: ${safeMessage}`, {
    retryable: true,
    cause: err,
  });
}

/**
 * Clones a repository into an isolated workspace directory, fetches the latest base branch,
 * and checks it out cleanly. Returns workspace path, git client, and cleanup function.
 *
 * @param {object} params
 * @param {string} params.repoUrl
 * @param {string} params.projectId
 * @param {string} params.runId
 * @param {string} [params.baseBranch="main"]
 * @param {string} params.workspaceRoot
 * @param {string} [params.githubToken=""]
 * @param {boolean} [params.preserveWorkspaceOnDebug=false]
 * @param {object} [params.logger]
 * @param {typeof simpleGit} [params.gitFactory=simpleGit]
 */
export async function cloneRepository({
  repoUrl,
  projectId,
  runId,
  baseBranch = "main",
  workspaceRoot,
  githubToken = "",
  preserveWorkspaceOnDebug = false,
  logger,
  gitFactory = simpleGit,
}) {
  const cleanUrl = stripUrlCredentials(repoUrl);
  const workspaceDir = resolveWorkspacePath(workspaceRoot, projectId, runId);
  const authEnv = buildGitAuthEnv(cleanUrl, githubToken);

  await fs.rm(workspaceDir, { recursive: true, force: true });
  await fs.mkdir(workspaceDir, { recursive: true });

  const cleanup = async () => {
    if (preserveWorkspaceOnDebug) {
      logger?.info("Preserving temporary workspace because DEBUG_PRESERVE_WORKSPACE is enabled", {
        runId,
        workspaceDir,
      });
      return;
    }
    await fs.rm(workspaceDir, { recursive: true, force: true });
  };

  try {
    logger?.info("Cloning repository into isolated workspace", {
      runId,
      projectId,
      repoUrl: cleanUrl,
      baseBranch,
      workspaceDir,
    });

    const rootGit = createAuthenticatedGit(workspaceDir, authEnv, gitFactory);
    await rootGit.clone(cleanUrl, workspaceDir, ["--no-tags"]);

    const repoGit = createAuthenticatedGit(workspaceDir, authEnv, gitFactory);
    await repoGit.fetch("origin", baseBranch, ["--prune"]);

    // Checkout base branch tracking origin/<baseBranch> cleanly
    const branches = await repoGit.branchLocal();
    if (branches.all.includes(baseBranch)) {
      await repoGit.checkout(baseBranch);
      await repoGit.reset(["--hard", `origin/${baseBranch}`]);
    } else {
      await repoGit.checkout(["-B", baseBranch, `origin/${baseBranch}`]);
    }

    const headSha = (await repoGit.revparse(["HEAD"])).trim();

    return {
      workspaceDir,
      repoUrl: cleanUrl,
      baseBranch,
      headSha,
      git: repoGit,
      authEnv,
      cleanup,
    };
  } catch (err) {
    await cleanup().catch(() => {});
    throw classifyGitError(err, cleanUrl, githubToken);
  }
}
