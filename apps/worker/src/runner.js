import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import dotenv from "dotenv";
import { loadConfig, extractConfiguredSecrets } from "./config.js";
import { ErrorCodes, LogSteps, RunStatuses, TaskStatuses, WorkerError, isWorkerError } from "./errors.js";
import { cloneRepository } from "./pipeline/clone.js";
import { buildRepositoryContext } from "./pipeline/context.js";
import { generatePatch } from "./pipeline/generate.js";
import { commitAndPushBranch } from "./pipeline/git.js";
import { applyPreparedPatch, validateAndPreparePatch } from "./pipeline/patch.js";
import { pickTaskForRun } from "./pipeline/picker.js";
import { createPullRequest } from "./pipeline/pullRequest.js";
import { executeWithRetry } from "./pipeline/retry.js";
import { RunQueueConsumer, createRedisConnection } from "./queue.js";
import { KillSwitch } from "./safety/killSwitch.js";
import { ProjectLockManager } from "./safety/lock.js";
import { createRedactor, redact } from "./safety/redact.js";
import { assertNoSecrets } from "./safety/secretScan.js";
import { SandboxExecutor } from "./sandbox/executor.js";
import { WorkerScheduler } from "./scheduler.js";
import { createBackendClient } from "./utils/backendClient.js";
import { CostCalculator } from "./utils/costCalculator.js";
import { createLogger } from "./utils/logger.js";

/**
 * Hydrates missing run/project/repo metadata from backendClient when BullMQ job payload
 * only includes `{ runId, attempt }` per @autodev/contracts/job.schema.
 */
async function hydrateRunContext(jobData, backendClient) {
  let runData = { ...jobData };
  if ((!runData.projectId || !runData.repoUrl) && backendClient) {
    const remoteRun = await backendClient.getRun(jobData.runId);
    if (remoteRun && typeof remoteRun === "object") {
      const payload = remoteRun.run && typeof remoteRun.run === "object" ? remoteRun.run : remoteRun;
      runData = {
        ...payload,
        ...runData,
        project: runData.project || payload.project || remoteRun.project,
        task: runData.task || payload.task || remoteRun.task,
        tasks: runData.tasks || payload.tasks || remoteRun.tasks,
        owner: runData.owner || payload.owner || remoteRun.owner || null,
      };
    }
  }

  const project = runData.project || {};
  const projectId = String(runData.projectId || project.id || project._id || "");
  const derivedRepoUrl =
    project.repoOwner && project.repoName
      ? `https://github.com/${project.repoOwner}/${project.repoName}.git`
      : "";
  const repoUrl = String(runData.repoUrl || project.repoUrl || project.repositoryUrl || derivedRepoUrl || "");
  const baseBranch = String(runData.baseBranch || project.defaultBranch || project.baseBranch || "");
  const githubToken = String(runData.githubToken || project.githubToken || "");

  return {
    runData,
    project: { ...project, id: projectId, repoUrl },
    projectId,
    repoUrl,
    baseBranch,
    githubToken,
  };
}

/**
 * Central AutoDev Worker Execution Engine.
 *
 * Orchestrates the exact pipeline:
 * PICK_TASK -> ACQUIRE_LOCK -> CHECK_KILL_SWITCH -> CLONE_REPOSITORY -> BUILD_CONTEXT ->
 * GENERATE_PATCH -> VALIDATE_PATCH -> APPLY_PATCH -> RUN_VERIFICATION -> RETRY_IF_FAILED ->
 * SECRET_SCAN -> CREATE_BRANCH -> COMMIT_AND_PUSH -> CREATE_PULL_REQUEST ->
 * UPDATE_RUN_STATUS -> CLEANUP_AND_RELEASE_LOCK
 *
 * @param {object} jobData
 * @param {object} [deps]
 */
export async function executeRun(jobData, deps = {}) {
  const config = deps.config || loadConfig();
  const secrets = extractConfiguredSecrets(config);
  const logger =
    deps.logger ||
    createLogger({
      level: config.logLevel,
      secrets,
    });
  const backendClient = deps.backendClient || createBackendClient(config, logger.redact);
  if (!logger.backendClient) {
    logger.backendClient = backendClient;
  }

  const redis = deps.redis || null;
  const killSwitch = deps.killSwitch || new KillSwitch({ redis, backendClient });
  const lockManager =
    deps.lockManager ||
    new ProjectLockManager({
      redis,
      backendClient,
      mode: config.backend.lockMode,
      ttlMs: config.lock.ttlMs,
      renewIntervalMs: config.lock.renewIntervalMs,
    });
  const executor =
    deps.executor ||
    new SandboxExecutor({
      config,
      docker: deps.docker,
      killSwitch,
      logger,
    });
  const costCalculator =
    deps.costCalculator ||
    new CostCalculator({
      inputRate: config.ai.inputRatePaise,
      outputRate: config.ai.outputRatePaise,
    });

  const cloneFn = deps.cloneRepositoryFn || cloneRepository;
  const pickTaskFn = deps.pickTaskForRunFn || pickTaskForRun;
  const buildContextFn = deps.buildRepositoryContextFn || buildRepositoryContext;
  const generatePatchFn = deps.generatePatchFn || generatePatch;
  const commitAndPushFn = deps.commitAndPushBranchFn || commitAndPushBranch;
  const createPrFn = deps.createPullRequestFn || createPullRequest;

  const signal = deps.signal;
  const runId = jobData.runId;
  const prOnly = Boolean(jobData.prOnly ?? config.modes.prOnly);

  let lockLease = null;
  let workspaceHandle = null;
  let selectedTask = null;
  let finalStatusSet = false;
  const steps = [];
  let collectedContextFiles = [];
  const collectedWarnings = [];

  try {
    // Hydrate run/project context
    const hydrated = await hydrateRunContext(jobData, backendClient);
    const { runData, project, projectId } = hydrated;
    const repoUrl = hydrated.repoUrl;
    const baseBranch = hydrated.baseBranch || config.git.defaultBaseBranch;
    const githubToken = hydrated.githubToken || config.git.githubToken;
    const effectiveDryRun = Boolean(
      jobData.dryRun ?? (["manual", "DRY_RUN"].includes(project.autonomy) ? true : config.modes.dryRun),
    );
    const effectivePrOnly = project.autonomy === "AUTO_MERGE_IF_GREEN" ? true : prOnly;
    const autoMerge = project.autonomy === "AUTO_MERGE_IF_GREEN" && !effectiveDryRun;
    const effectiveCoAuthor =
      config.git.coAuthor ||
      (runData.owner?.name && runData.owner?.email ? `${runData.owner.name} <${runData.owner.email}>` : "");
    if (hydrated.githubToken && !secrets.includes(hydrated.githubToken)) {
      secrets.push(hydrated.githubToken);
      const updatedRedact = createRedactor(secrets);
      logger.redact = updatedRedact;
      backendClient.redactFn = updatedRedact;
    }
    const effectiveConfig =
      typeof project.timeoutSec === "number" && project.timeoutSec > 0
        ? { ...config, sandbox: { ...config.sandbox, timeoutMs: project.timeoutSec * 1000 } }
        : config;

    if (!projectId) {
      throw new WorkerError(ErrorCodes.VALIDATION_ERROR, `Run "${runId}" is missing projectId`);
    }

    await safeUpdateRun(backendClient, runId, { status: RunStatuses.RUNNING }, logger);

    // 1. PICK_TASK
    const pickStart = Date.now();
    await logger.emitEvent({
      runId,
      step: LogSteps.PICK_TASK,
      status: "RUNNING",
      message: "Selecting highest-priority eligible task",
      metadata: { projectId },
    });

    const pickResult = await pickTaskFn({
      run: runData,
      project,
      backendClient,
      defaultMaxAttempts: config.patch.maxRetries + 1,
    });

    selectedTask = pickResult.selectedTask;
    if (!selectedTask) {
      await logger.emitEvent({
        runId,
        step: LogSteps.PICK_TASK,
        status: "SKIPPED",
        message: "No eligible tasks available for execution",
        duration: Date.now() - pickStart,
        metadata: { skippedReasons: pickResult.skippedReasons, cycles: pickResult.cycles },
      });
      await safeUpdateRun(backendClient, runId, { status: RunStatuses.SUCCEEDED, skipped: true }, logger);
      finalStatusSet = true;
      return { runId, status: RunStatuses.SUCCEEDED, skipped: true, reason: "NO_ELIGIBLE_TASK" };
    }

    const taskId = String(selectedTask.id ?? selectedTask._id ?? selectedTask.taskId);
    steps.push({
      name: LogSteps.PICK_TASK,
      status: "DONE",
      durationMs: Date.now() - pickStart,
      detail: `Selected task ${taskId}: ${selectedTask.title || "Untitled"}`,
    });
    await logger.emitEvent({
      runId,
      step: LogSteps.PICK_TASK,
      status: "SUCCEEDED",
      message: `Selected task ${taskId}: ${selectedTask.title || "Untitled"}`,
      duration: Date.now() - pickStart,
      metadata: { taskId, priority: selectedTask.priority },
    });

    // 2. ACQUIRE_LOCK
    lockLease = await lockManager.acquire(projectId, runId);

    // Mark task IN_PROGRESS once lock is acquired
    await safeUpdateTask(backendClient, taskId, { status: TaskStatuses.IN_PROGRESS, projectId, runId }, logger);

    // 3. CHECK_KILL_SWITCH
    await killSwitch.assertActive({ runId, projectId, project, signal });

    if (!repoUrl) {
      throw new WorkerError(ErrorCodes.REPO_NOT_FOUND, `Project "${projectId}" has no repository URL configured`);
    }

    // 4. CLONE_REPOSITORY
    const cloneStart = Date.now();
    await logger.emitEvent({
      runId,
      step: LogSteps.CLONE_REPOSITORY,
      status: "RUNNING",
      message: `Cloning repository on base branch "${baseBranch}"`,
      metadata: { projectId, baseBranch },
    });

    workspaceHandle = await cloneFn({
      repoUrl,
      projectId,
      runId,
      baseBranch,
      workspaceRoot: config.git.workspaceRoot,
      githubToken,
      preserveWorkspaceOnDebug: config.git.preserveWorkspaceOnDebug,
      logger,
    });

    steps.push({
      name: LogSteps.CLONE_REPOSITORY,
      status: "DONE",
      durationMs: Date.now() - cloneStart,
      detail: `Cloned ${baseBranch} at ${workspaceHandle.headSha}`,
    });
    await logger.emitEvent({
      runId,
      step: LogSteps.CLONE_REPOSITORY,
      status: "SUCCEEDED",
      message: `Repository cloned at ${workspaceHandle.headSha}`,
      duration: Date.now() - cloneStart,
      metadata: { baseBranch, headSha: workspaceHandle.headSha },
    });

    await killSwitch.assertActive({ runId, projectId, project, signal });

    // 5. BUILD_CONTEXT
    const contextStart = Date.now();
    await logger.emitEvent({
      runId,
      step: LogSteps.BUILD_CONTEXT,
      status: "RUNNING",
      message: "Analyzing repository and building budgeted AI context",
    });

    const contextData = await buildContextFn({
      workspaceDir: workspaceHandle.workspaceDir,
      task: selectedTask,
      maxFiles: config.ai.contextMaxFiles,
      maxFileBytes: config.ai.contextMaxFileBytes,
      tokenBudget: config.ai.contextTokenBudget,
      logger,
    });

    collectedContextFiles = Array.isArray(contextData.selectedPaths) ? contextData.selectedPaths : [];
    steps.push({
      name: LogSteps.BUILD_CONTEXT,
      status: "DONE",
      durationMs: Date.now() - contextStart,
      detail: `${collectedContextFiles.length} files (~${contextData.estimatedTokens} tokens)`,
    });
    await logger.emitEvent({
      runId,
      step: LogSteps.BUILD_CONTEXT,
      status: "SUCCEEDED",
      message: `Built context with ${contextData.selectedPaths.length} files (~${contextData.estimatedTokens} tokens)`,
      duration: Date.now() - contextStart,
      metadata: {
        selectedPaths: contextData.selectedPaths,
        estimatedTokens: contextData.estimatedTokens,
      },
    });

    await killSwitch.assertActive({ runId, projectId, project, signal });

    // 6. GENERATE_PATCH
    const genStart = Date.now();
    await logger.emitEvent({
      runId,
      step: LogSteps.GENERATE_CODE,
      status: "RUNNING",
      message: "Generating initial code patch via AI service",
      metadata: { attempt: 0 },
    });

    const initialPatch = await generatePatchFn({
      backendClient,
      runId,
      task: selectedTask,
      conventions: contextData.conventions,
      repoTree: contextData.repoTree,
      contextFiles: contextData.contextFiles,
      previousPatch: null,
      errorOutput: null,
      attempt: 0,
      maxTokens: config.ai.maxTokens,
      model: project.model,
      logger,
    });

    costCalculator.recordAttempt(0, initialPatch.usage, { model: initialPatch.model });
    if (Array.isArray(initialPatch.warnings)) {
      collectedWarnings.push(...initialPatch.warnings);
    }

    steps.push({
      name: LogSteps.GENERATE_CODE,
      status: "DONE",
      durationMs: Date.now() - genStart,
      detail: initialPatch.summary || "AI patch generated",
    });
    await logger.emitEvent({
      runId,
      step: LogSteps.GENERATE_CODE,
      status: "SUCCEEDED",
      message: initialPatch.summary || "AI patch generated",
      duration: Date.now() - genStart,
      metadata: { attempt: 0, model: initialPatch.model },
    });

    await killSwitch.assertActive({ runId, projectId, project, signal });

    // 7 & 8. VALIDATE_PATCH -> APPLY_PATCH
    const patchStart = Date.now();
    await logger.emitEvent({
      runId,
      step: LogSteps.APPLY_PATCH,
      status: "RUNNING",
      message: "Validating and applying generated patch",
    });

    const preparedPatch = await validateAndPreparePatch({
      workspaceDir: workspaceHandle.workspaceDir,
      patchInput: initialPatch,
      maxChangedFiles: project.maxFiles ?? config.patch.maxChangedFiles,
      maxChangedLines: project.maxLines ?? config.patch.maxChangedLines,
      allowLockfileChanges: config.patch.allowLockfileChanges,
      forbiddenPaths: project.forbiddenPaths || [],
    });

    const appliedPatch = await applyPreparedPatch({
      prepared: preparedPatch,
      git: workspaceHandle.git,
      logger,
    });

    steps.push({
      name: LogSteps.APPLY_PATCH,
      status: "DONE",
      durationMs: Date.now() - patchStart,
      detail: `Applied patch to ${appliedPatch.changedFiles.length} file(s)`,
    });
    await logger.emitEvent({
      runId,
      step: LogSteps.APPLY_PATCH,
      status: "SUCCEEDED",
      message: `Applied patch to ${appliedPatch.changedFiles.length} file(s)`,
      duration: Date.now() - patchStart,
      metadata: {
        changedFiles: appliedPatch.changedFiles.map((f) => f.path),
        totalChangedLines: appliedPatch.totalChangedLines,
      },
    });

    await killSwitch.assertActive({ runId, projectId, project, signal });

    // 9 & 10. RUN_VERIFICATION -> RETRY_IF_FAILED
    const verifyStart = Date.now();
    const retryOutcome = await executeWithRetry({
      runId,
      task: selectedTask,
      project,
      run: runData,
      contextData,
      workspaceDir: workspaceHandle.workspaceDir,
      git: workspaceHandle.git,
      baseSha: workspaceHandle.headSha,
      initialPatch,
      initialAppliedPatch: appliedPatch,
      executor,
      config: effectiveConfig,
      backendClient,
      costCalculator,
      killSwitch,
      signal,
      logger,
      secrets,
      generatePatchFn,
      verifyFn: deps.runVerificationChecksFn,
    });

    // If verification failed without throwing, never proceed to GitHub
    if (!retryOutcome.passed) {
      throw new WorkerError(ErrorCodes.TEST_FAILED, "Verification did not pass; blocking GitHub push");
    }

    if (Array.isArray(retryOutcome.finalPatch?.warnings)) {
      collectedWarnings.push(...retryOutcome.finalPatch.warnings);
    }
    steps.push({
      name: LogSteps.VERIFY_CODE,
      status: "DONE",
      durationMs: Date.now() - verifyStart,
      detail: `Verified with ${retryOutcome.retriesUsed} retry(s)`,
    });

    await killSwitch.assertActive({ runId, projectId, project, signal });

    // 11. SECRET_SCAN on final diff before GitHub push
    assertNoSecrets({
      diff: retryOutcome.appliedPatch.diff,
    });

    // 12 & 13. CREATE_BRANCH -> COMMIT_AND_PUSH
    const pushStart = Date.now();
    await logger.emitEvent({
      runId,
      step: LogSteps.PUSH_TO_GITHUB,
      status: "RUNNING",
      message: effectiveDryRun ? "Creating local branch & commit (DRY_RUN)" : "Creating branch, committing, and pushing to GitHub",
      metadata: { dryRun: effectiveDryRun, prOnly: effectivePrOnly },
    });

    const gitResult = await commitAndPushFn({
      git: workspaceHandle.git,
      repoUrl: workspaceHandle.repoUrl,
      baseBranch,
      task: selectedTask,
      summary: retryOutcome.finalPatch.summary,
      changedFiles: retryOutcome.appliedPatch.changedFiles,
      githubToken,
      authorName: config.git.authorName,
      authorEmail: config.git.authorEmail,
      coAuthor: effectiveCoAuthor,
      prOnly: effectivePrOnly,
      dryRun: effectiveDryRun,
      logger,
    });

    steps.push({
      name: LogSteps.PUSH_TO_GITHUB,
      status: "DONE",
      durationMs: Date.now() - pushStart,
      detail: gitResult.branchName,
    });
    await logger.emitEvent({
      runId,
      step: LogSteps.PUSH_TO_GITHUB,
      status: "SUCCEEDED",
      message: effectiveDryRun
        ? `DRY_RUN: branch "${gitResult.branchName}" committed locally`
        : `Pushed branch "${gitResult.branchName}" (${gitResult.commitSha})`,
      duration: Date.now() - pushStart,
      metadata: {
        branchName: gitResult.branchName,
        commitSha: gitResult.commitSha,
        pushed: gitResult.pushed,
        dryRun: effectiveDryRun,
      },
    });

    await killSwitch.assertActive({ runId, projectId, project, signal });

    // 14. CREATE_PULL_REQUEST
    const prStart = Date.now();
    const costSummary = costCalculator.getSummary();
    await logger.emitEvent({
      runId,
      step: LogSteps.CREATE_PULL_REQUEST,
      status: "RUNNING",
      message: effectiveDryRun ? "Generating Pull Request preview (DRY_RUN)" : "Creating GitHub Pull Request",
      metadata: { branchName: gitResult.branchName, baseBranch, dryRun: effectiveDryRun },
    });

    const prResult = await createPrFn({
      runId,
      project,
      repoUrl: workspaceHandle.repoUrl,
      task: selectedTask,
      branchName: gitResult.branchName,
      baseBranch,
      summary: retryOutcome.finalPatch.summary,
      changedFiles: retryOutcome.appliedPatch.changedFiles,
      verification: retryOutcome.verification,
      retriesUsed: retryOutcome.retriesUsed,
      costSummary,
      githubToken,
      dryRun: effectiveDryRun,
      autoMerge,
      octokitClient: deps.octokitClient,
      backendClient,
      logger,
    });

    steps.push({
      name: LogSteps.CREATE_PULL_REQUEST,
      status: "DONE",
      durationMs: Date.now() - prStart,
      detail: effectiveDryRun ? "DRY_RUN skipped remote PR" : prResult.prUrl || `PR #${prResult.prNumber}`,
    });
    await logger.emitEvent({
      runId,
      step: LogSteps.CREATE_PULL_REQUEST,
      status: "SUCCEEDED",
      message: effectiveDryRun
        ? "DRY_RUN: Pull Request creation skipped"
        : `Pull Request #${prResult.prNumber} ready: ${prResult.prUrl}`,
      duration: Date.now() - prStart,
      metadata: {
        prNumber: prResult.prNumber,
        prUrl: prResult.prUrl,
        existing: prResult.existing,
        dryRun: effectiveDryRun,
      },
    });

    const rawDiff = retryOutcome.appliedPatch?.diff || "";
    const diffStats = computeDiffStats(rawDiff, retryOutcome.appliedPatch?.changedFiles?.length || 0);
    const checkOutputs = Array.isArray(retryOutcome.verification?.checks)
      ? retryOutcome.verification.checks.map((c) => ({
          name: c.name || "check",
          status: c.status || "",
          exitCode: typeof c.exitCode === "number" ? c.exitCode : null,
          durationMs: typeof c.durationMs === "number" ? c.durationMs : null,
          output: [c.stdout, c.stderr].filter(Boolean).join("\n").slice(0, 8000),
        }))
      : [];
    const dedupedWarnings = [...new Set(collectedWarnings)];

    // 15. UPDATE_RUN_STATUS
    await costCalculator.reportToBackend(backendClient, runId).catch(() => {});
    await safeUpdateRun(
      backendClient,
      runId,
      {
        status: RunStatuses.SUCCEEDED,
        taskId,
        branchName: gitResult.branchName,
        commitSha: gitResult.commitSha,
        prNumber: prResult.prNumber,
        prUrl: prResult.prUrl,
        retriesUsed: retryOutcome.retriesUsed,
        dryRun: effectiveDryRun,
        costPaise: costSummary.metadataAvailable ? costSummary.totalCostPaise : undefined,
        cost: costSummary.metadataAvailable ? costSummary : undefined,
        diff: rawDiff,
        diffStats,
        steps,
        tokens: {
          inputTokens: costSummary.inputTokens || 0,
          outputTokens: costSummary.outputTokens || 0,
        },
        contextFiles: collectedContextFiles,
        warnings: dedupedWarnings,
        checkOutputs,
      },
      logger,
    );
    finalStatusSet = true;

    return {
      runId,
      taskId,
      status: RunStatuses.SUCCEEDED,
      branchName: gitResult.branchName,
      commitSha: gitResult.commitSha,
      prNumber: prResult.prNumber,
      prUrl: prResult.prUrl,
      retriesUsed: retryOutcome.retriesUsed,
      dryRun: effectiveDryRun,
      cost: costSummary,
    };
  } catch (err) {
    const safeMessage = String(redact(err?.message || String(err), secrets));
    const code = isWorkerError(err) ? err.code : ErrorCodes.BACKEND_API_ERROR;

    logger.error("Run execution failed", {
      runId,
      code,
      error: safeMessage,
    });

    if (!finalStatusSet) {
      const telemetryOnFailure = {
        errorCode: code,
        steps,
        contextFiles: collectedContextFiles,
        warnings: [...new Set(collectedWarnings)],
      };
      if (err?.details?.needsHuman) {
        // Already transitioned to NEEDS_HUMAN by retry engine
        await safeUpdateRun(backendClient, runId, telemetryOnFailure, logger);
        finalStatusSet = true;
      } else if (code === ErrorCodes.RUN_CANCELLED || code === ErrorCodes.KILL_SWITCH_ACTIVE) {
        await safeUpdateRun(
          backendClient,
          runId,
          { status: RunStatuses.CANCELLED, error: { code, message: safeMessage }, ...telemetryOnFailure },
          logger,
        );
        finalStatusSet = true;
      } else {
        await safeUpdateRun(
          backendClient,
          runId,
          { status: RunStatuses.FAILED, error: { code, message: safeMessage }, ...telemetryOnFailure },
          logger,
        );
        finalStatusSet = true;
      }
    }

    throw err;
  } finally {
    // 16. CLEANUP_AND_RELEASE_LOCK
    if (workspaceHandle) {
      await workspaceHandle.cleanup().catch((cleanupErr) => {
        logger.warn("Workspace cleanup error", {
          runId,
          error: String(redact(cleanupErr?.message || String(cleanupErr), secrets)),
        });
      });
    }
    if (lockLease) {
      await lockManager.release(lockLease).catch((lockErr) => {
        logger.warn("Lock release error", {
          runId,
          error: String(redact(lockErr?.message || String(lockErr), secrets)),
        });
      });
    }
  }
}

function computeDiffStats(diffText, fallbackFilesCount = 0) {
  let additions = 0;
  let deletions = 0;
  let fileHeaders = 0;
  for (const line of String(diffText || "").split("\n")) {
    if (line.startsWith("diff --git ")) {
      fileHeaders += 1;
    } else if (line.startsWith("+") && !line.startsWith("+++")) {
      additions += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      deletions += 1;
    }
  }
  return {
    filesChanged: fileHeaders || fallbackFilesCount,
    additions,
    deletions,
  };
}

async function safeUpdateRun(backendClient, runId, payload, logger) {
  if (!backendClient || !runId) return;
  try {
    await backendClient.updateRunStatus(runId, payload);
  } catch (err) {
    logger?.warn("Failed to update run status on backend", {
      runId,
      status: payload.status,
      error: err?.message || String(err),
    });
  }
}

async function safeUpdateTask(backendClient, taskId, payload, logger) {
  if (!backendClient || !taskId) return;
  try {
    await backendClient.updateTaskStatus(taskId, payload);
  } catch (err) {
    logger?.warn("Failed to update task status on backend", {
      taskId,
      status: payload.status,
      error: err?.message || String(err),
    });
  }
}

/**
 * Boots the worker daemon (BullMQ consumer + optional scheduler).
 */
export async function startWorkerDaemon() {
  dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.env") });
  dotenv.config();
  const config = loadConfig();
  const secrets = extractConfiguredSecrets(config);
  const logger = createLogger({ level: config.logLevel, secrets });
  const backendClient = createBackendClient(config, logger.redact);
  logger.backendClient = backendClient;

  const redis = createRedisConnection(config.redis.url, logger);

  const consumer = new RunQueueConsumer({
    config,
    redis,
    backendClient,
    logger,
    executeRun: (jobData, ctx) =>
      executeRun(jobData, {
        config,
        redis,
        backendClient,
        logger,
        signal: ctx.signal,
      }),
  });
  consumer.start();

  let scheduler = null;
  if (config.scheduler.enabled) {
    scheduler = new WorkerScheduler({
      config,
      redis,
      backendClient,
      logger,
    });
    scheduler.start();
  }

  const shutdown = async (sig) => {
    logger.info(`Received ${sig}, stopping AutoDev worker`);
    if (scheduler) {
      await scheduler.stop();
    }
    await consumer.shutdown();
    try {
      await redis.quit();
    } catch {
      redis.disconnect?.();
    }
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  return { consumer, scheduler, redis, logger };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startWorkerDaemon().catch((err) => {
    console.error("Fatal error starting AutoDev worker:", err);
    process.exit(1);
  });
}
