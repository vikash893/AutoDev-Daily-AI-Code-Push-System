import { ErrorCodes, WorkerError } from "../errors.js";
import { redact } from "../safety/redact.js";
import { buildGitAuthEnv, stripUrlCredentials } from "./clone.js";

/**
 * Formats branch name as `autodev/T-001-task-name`.
 * @param {object} task
 */
export function buildBranchName(task = {}) {
  const rawId = String(task.code || task.key || task.id || task._id || task.taskId || "task")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/^-+|-+$/g, "");

  const rawTitle = String(task.title || "update")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");

  const idPart = rawId || "task";
  const titlePart = rawTitle || "changes";
  return `autodev/${idPart}-${titlePart}`;
}

/**
 * Formats a conventional commit message with task ID and AutoDev attribution.
 * Includes Co-authored-by only when explicitly configured.
 */
export function buildCommitMessage({ task = {}, summary = "", coAuthor = "" }) {
  const taskId = String(task.code || task.key || task.id || task._id || task.taskId || "unknown");
  const title = String(task.title || "automated update").trim();
  const type = inferConventionalType(title);
  const subject = `${type}(autodev): ${title} (${taskId})`.slice(0, 100);

  const lines = [subject, ""];
  if (summary) {
    lines.push(summary.trim(), "");
  }
  lines.push(`Task-ID: ${taskId}`);
  lines.push("Automated-by: AutoDev Worker");

  if (coAuthor && coAuthor.trim()) {
    lines.push(`Co-authored-by: ${coAuthor.trim()}`);
  }

  return lines.join("\n");
}

function inferConventionalType(title) {
  const lower = title.toLowerCase();
  if (lower.startsWith("fix") || lower.includes("bug")) return "fix";
  if (lower.startsWith("refactor")) return "refactor";
  if (lower.startsWith("test")) return "test";
  if (lower.startsWith("doc")) return "docs";
  if (lower.startsWith("chore")) return "chore";
  return "feat";
}

/**
 * Creates a feature branch, stages validated changes, commits with AutoDev attribution,
 * and pushes to origin (unless DRY_RUN is enabled).
 * Never pushes directly to default/base branches in PR_ONLY mode.
 */
export async function commitAndPushBranch({
  git,
  repoUrl,
  baseBranch = "main",
  task = {},
  branchName: branchNameOverride,
  summary = "",
  changedFiles = [],
  githubToken = "",
  authorName = "AutoDev Bot",
  authorEmail = "autodev-bot@users.noreply.github.com",
  coAuthor = "",
  prOnly = true,
  dryRun = false,
  logger,
}) {
  if (!git) {
    throw new WorkerError(ErrorCodes.GIT_PUSH_ERROR, "Git instance is required");
  }

  const branchName = branchNameOverride || buildBranchName(task);
  const protectedBranches = new Set([baseBranch, "main", "master"]);
  if (prOnly && protectedBranches.has(branchName)) {
    throw new WorkerError(
      ErrorCodes.GIT_PUSH_ERROR,
      `Refusing to push directly to protected branch "${branchName}" in PR_ONLY mode`,
      { retryable: false },
    );
  }

  const cleanUrl = stripUrlCredentials(repoUrl);
  const authEnv = buildGitAuthEnv(cleanUrl, githubToken);
  const authedGit = git.env(authEnv);

  try {
    // Configure local commit identity inside the temporary repo only
    await authedGit.addConfig("user.name", authorName, false, "local");
    await authedGit.addConfig("user.email", authorEmail, false, "local");

    await authedGit.checkoutLocalBranch(branchName);

    const status = await authedGit.status();
    if (status.files.length === 0) {
      throw new WorkerError(ErrorCodes.PATCH_APPLY_ERROR, "No file changes present in workspace to commit", {
        retryable: false,
      });
    }

    if (changedFiles.length > 0) {
      const pathsToStage = changedFiles.map((f) => (typeof f === "string" ? f : f.path)).filter(Boolean);
      await authedGit.add(pathsToStage);
    } else {
      await authedGit.add(["-A"]);
    }

    const commitMessage = buildCommitMessage({ task, summary, coAuthor });
    const commitResult = await authedGit.commit(commitMessage);
    const commitSha = commitResult?.commit || (await authedGit.revparse(["HEAD"])).trim();

    if (dryRun) {
      logger?.info("DRY_RUN enabled: committed locally and skipped git push", {
        branchName,
        commitSha,
      });
      return {
        branchName,
        commitSha,
        pushed: false,
        dryRun: true,
        commitMessage,
      };
    }

    await authedGit.push(["-u", "origin", branchName]);

    logger?.info("Branch pushed to GitHub", {
      branchName,
      commitSha,
      repoUrl: cleanUrl,
    });

    return {
      branchName,
      commitSha,
      pushed: true,
      dryRun: false,
      commitMessage,
    };
  } catch (err) {
    if (err instanceof WorkerError) throw err;
    const safeMsg = String(redact(err?.message || String(err), githubToken ? [githubToken] : []));
    const lower = safeMsg.toLowerCase();

    if (lower.includes("authentication") || lower.includes("403") || lower.includes("permission")) {
      throw new WorkerError(ErrorCodes.GITHUB_AUTH_ERROR, `Git push authentication failed: ${safeMsg}`, {
        retryable: false,
        cause: err,
      });
    }

    throw new WorkerError(ErrorCodes.GIT_PUSH_ERROR, `Failed to commit/push branch "${branchName}": ${safeMsg}`, {
      retryable: true,
      cause: err,
    });
  }
}
