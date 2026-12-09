import { Octokit } from "@octokit/rest";
import { ErrorCodes, TaskStatuses, WorkerError } from "../errors.js";
import { redact } from "../safety/redact.js";

/**
 * Extracts `{ owner, repo }` from project metadata or a GitHub remote URL.
 * @param {object} params
 */
export function parseGitHubRepo({ project = {}, repoUrl = "" }) {
  if (project.owner && project.repo) {
    return { owner: String(project.owner), repo: String(project.repo) };
  }
  const fullName = project.repoFullName || project.fullName;
  if (typeof fullName === "string" && fullName.includes("/")) {
    const [owner, repo] = fullName.split("/");
    return { owner: owner.trim(), repo: repo.replace(/\.git$/i, "").trim() };
  }

  const trimmed = String(repoUrl || "").trim();
  // HTTPS: https://github.com/owner/repo.git
  const httpsMatch = trimmed.match(/github\.com[/:]([^/]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  if (httpsMatch) {
    return { owner: httpsMatch[1], repo: httpsMatch[2] };
  }

  throw new WorkerError(
    ErrorCodes.PR_CREATION_ERROR,
    `Unable to determine GitHub owner/repo from project metadata or URL: "${redact(trimmed)}"`,
    { retryable: false },
  );
}

/**
 * Formats a detailed Pull Request body with all required metadata.
 */
export function buildPullRequestBody({
  runId,
  task = {},
  summary = "",
  changedFiles = [],
  verification = {},
  retriesUsed = 0,
  costSummary = null,
}) {
  const taskId = String(task.code || task.key || task.id || task._id || task.taskId || "N/A");
  const changedList =
    changedFiles.length > 0
      ? changedFiles.map((f) => `- \`${typeof f === "string" ? f : f.path}\``).join("\n")
      : "- None";

  const checksRows =
    Array.isArray(verification?.checks) && verification.checks.length > 0
      ? verification.checks
          .map((c) => `| ${c.name} | \`${c.command}\` | ${c.status} | ${c.durationMs ?? 0}ms |`)
          .join("\n")
      : "| - | - | - | - |";

  const costLine =
    costSummary && costSummary.metadataAvailable && costSummary.totalCostPaise !== null
      ? `${costSummary.totalCostPaise} paise (input: ${costSummary.inputTokens ?? "N/A"}, output: ${costSummary.outputTokens ?? "N/A"})`
      : "Unavailable (no token usage reported)";

  return [
    `## Task: ${task.title || taskId}`,
    "",
    task.description ? `${task.description.trim()}\n` : "",
    "### Implementation Summary",
    summary || "Automated implementation generated and verified by AutoDev Worker.",
    "",
    "### Changed Files",
    changedList,
    "",
    "### Verification Results",
    "| Check | Command | Status | Duration |",
    "| --- | --- | --- | --- |",
    checksRows,
    "",
    "### Execution Metadata",
    `- **Task ID**: \`${taskId}\``,
    `- **Run ID**: \`${runId}\``,
    `- **Retries Used**: ${retriesUsed}`,
    `- **Execution Cost**: ${costLine}`,
    "",
    "_Created automatically by AutoDev Worker. Task remains in review until this PR is merged._",
  ].join("\n");
}

function classifyOctokitError(err, token) {
  const status = err?.status ?? err?.response?.status;
  const rawMsg = err?.message || String(err);
  const safeMsg = String(redact(rawMsg, token ? [token] : []));
  const headers = err?.response?.headers || {};

  if (status === 401) {
    return new WorkerError(ErrorCodes.GITHUB_AUTH_ERROR, `GitHub authentication failed (401): ${safeMsg}`, {
      retryable: false,
      statusCode: 401,
      cause: err,
    });
  }

  if (status === 429 || (status === 403 && headers["x-ratelimit-remaining"] === "0")) {
    return new WorkerError(ErrorCodes.RATE_LIMIT_ERROR, `GitHub API rate limit exceeded: ${safeMsg}`, {
      retryable: true,
      statusCode: status,
      details: { resetAt: headers["x-ratelimit-reset"] },
      cause: err,
    });
  }

  if (status === 403) {
    return new WorkerError(ErrorCodes.GITHUB_AUTH_ERROR, `GitHub permission denied (403): ${safeMsg}`, {
      retryable: false,
      statusCode: 403,
      cause: err,
    });
  }

  const isNetworkOrServer = !status || status >= 500;
  return new WorkerError(ErrorCodes.PR_CREATION_ERROR, `GitHub PR operation failed: ${safeMsg}`, {
    retryable: isNetworkOrServer,
    statusCode: status,
    cause: err,
  });
}

/**
 * Creates a GitHub Pull Request using Octokit, guarding against duplicates and existing open PRs.
 * Never marks a task DONE when creating a PR (only IN_REVIEW).
 */
export async function createPullRequest({
  runId,
  project = {},
  repoUrl = "",
  task = {},
  branchName,
  baseBranch = "main",
  summary = "",
  changedFiles = [],
  verification = {},
  retriesUsed = 0,
  costSummary = null,
  githubToken = "",
  dryRun = false,
  autoMerge = false,
  octokitClient,
  backendClient,
  logger,
}) {
  const { owner, repo } = parseGitHubRepo({ project, repoUrl });
  const taskId = String(task.code || task.key || task.id || task._id || task.taskId || "");
  const title = taskId ? `[${taskId}] ${task.title || "AutoDev update"}` : String(task.title || "AutoDev update");
  const body = buildPullRequestBody({
    runId,
    task,
    summary,
    changedFiles,
    verification,
    retriesUsed,
    costSummary,
  });

  if (dryRun) {
    logger?.info("DRY_RUN enabled: skipped remote GitHub PR creation", {
      runId,
      owner,
      repo,
      branchName,
      baseBranch,
    });
    return {
      created: false,
      existing: false,
      dryRun: true,
      prNumber: null,
      prUrl: null,
      title,
      body,
      branchName,
      baseBranch,
    };
  }

  if (!octokitClient && !githubToken) {
    throw new WorkerError(ErrorCodes.GITHUB_AUTH_ERROR, "GITHUB_TOKEN is required to create a Pull Request", {
      retryable: false,
    });
  }

  const octokit = octokitClient || new Octokit({ auth: githubToken });

  try {
    // Check for existing open PR on the same head branch to prevent duplicates
    const existingList = await octokit.rest.pulls.list({
      owner,
      repo,
      head: `${owner}:${branchName}`,
      base: baseBranch,
      state: "open",
      per_page: 5,
    });

    if (Array.isArray(existingList.data) && existingList.data.length > 0) {
      const existingPr = existingList.data[0];
      logger?.info("Existing open Pull Request found; reusing without duplicate creation", {
        runId,
        prNumber: existingPr.number,
        prUrl: existingPr.html_url,
      });
      await updateTaskInReview(backendClient, task, existingPr.html_url, existingPr.number, project, runId, logger);
      return {
        created: false,
        existing: true,
        dryRun: false,
        prNumber: existingPr.number,
        prUrl: existingPr.html_url,
        title: existingPr.title,
        branchName,
        baseBranch,
      };
    }

    const created = await octokit.rest.pulls.create({
      owner,
      repo,
      title: title.slice(0, 240),
      head: branchName,
      base: baseBranch,
      body,
    });

    const pr = created.data;
    logger?.info("Created GitHub Pull Request", {
      runId,
      prNumber: pr.number,
      prUrl: pr.html_url,
      branchName,
      baseBranch,
    });

    // Move task to IN_REVIEW (never DONE — DONE happens only after PR merge webhook)
    await updateTaskInReview(backendClient, task, pr.html_url, pr.number, project, runId, logger);

    let merged = false;
    if (autoMerge) {
      try {
        await octokit.rest.pulls.merge({
          owner,
          repo,
          pull_number: pr.number,
          merge_method: "squash",
        });
        merged = true;
        logger?.info("Auto-merged green Pull Request (AUTO_MERGE_IF_GREEN)", {
          runId,
          prNumber: pr.number,
        });
      } catch (mergeErr) {
        logger?.warn("Auto-merge skipped or blocked by repository rules", {
          runId,
          prNumber: pr.number,
          error: mergeErr?.message || String(mergeErr),
        });
      }
    }

    return {
      created: true,
      existing: false,
      dryRun: false,
      merged,
      prNumber: pr.number,
      prUrl: pr.html_url,
      title: pr.title,
      branchName,
      baseBranch,
    };
  } catch (err) {
    if (err instanceof WorkerError) throw err;
    throw classifyOctokitError(err, githubToken);
  }
}

async function updateTaskInReview(backendClient, task, prUrl, prNumber, project, runId, logger) {
  const taskId = task?.id || task?._id || task?.taskId;
  if (!backendClient || !taskId) return;
  try {
    await backendClient.updateTaskStatus(taskId, {
      status: TaskStatuses.IN_REVIEW,
      projectId: project?.id || task?.projectId,
      prNumber,
      prUrl,
      runId,
    });
  } catch (err) {
    logger?.warn("Failed to update task status to IN_REVIEW", {
      taskId,
      runId,
      error: err?.message || String(err),
    });
  }
}
