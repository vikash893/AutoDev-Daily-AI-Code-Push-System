import { ErrorCodes, LogSteps, RunStatuses, TaskStatuses, WorkerError } from "../errors.js";
import { redact } from "../safety/redact.js";
import { runVerificationChecks } from "./checks.js";
import { generatePatch } from "./generate.js";
import { applyPreparedPatch, validateAndPreparePatch } from "./patch.js";

/**
 * Resets workspace back to base commit before applying a corrected retry patch
 * so partial changes from a failed attempt do not conflict or accumulate.
 */
async function resetWorkspaceToBase({ git, baseSha }) {
  if (!git) return;
  if (baseSha) {
    await git.reset(["--hard", baseSha]);
  } else {
    await git.reset(["--hard", "HEAD"]);
  }
  await git.clean("f", ["-d"]);
}

/**
 * Executes the initial verification and up to `maxRetries` (hard-capped at 2) AI-assisted retry cycles.
 * On total exhaustion, transitions run and task to NEEDS_HUMAN and preserves failure logs
 * without creating any branch or pushing changes.
 */
export async function executeWithRetry({
  runId,
  task,
  project = {},
  run = {},
  contextData,
  workspaceDir,
  git,
  baseSha,
  initialPatch,
  initialAppliedPatch,
  executor,
  config,
  backendClient,
  costCalculator,
  killSwitch,
  signal,
  logger,
  secrets = [],
  generatePatchFn = generatePatch,
  verifyFn = runVerificationChecks,
}) {
  const projectMaxRetries = typeof project?.maxRetries === "number" ? project.maxRetries : config.patch.maxRetries;
  const maxRetries = Math.min(Math.max(0, Number(projectMaxRetries ?? 2)), 2);
  let currentPatch = initialPatch;
  let currentApplied = initialAppliedPatch;
  let retriesUsed = 0;
  const attemptLogs = [];

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (killSwitch) {
      await killSwitch.assertActive({ runId, projectId: project.id || run.projectId, project, signal });
    }

    const verifyStart = Date.now();
    await logger?.emitEvent({
      runId,
      step: LogSteps.VERIFY_CODE,
      status: "RUNNING",
      message: attempt === 0 ? "Running verification checks" : `Running verification checks (retry ${attempt}/${maxRetries})`,
      metadata: { attempt, maxRetries },
    });

    const verification = await verifyFn({
      workspaceDir,
      executor,
      config,
      project,
      run,
      runId,
      killSwitch,
      signal,
      logger,
      secrets,
    });

    if (verification.passed) {
      await logger?.emitEvent({
        runId,
        step: LogSteps.VERIFY_CODE,
        status: "SUCCEEDED",
        message: "All required verification checks passed",
        duration: Date.now() - verifyStart,
        metadata: {
          attempt,
          retriesUsed,
          checks: verification.checks.map((c) => ({ name: c.name, status: c.status, durationMs: c.durationMs })),
        },
      });

      return {
        passed: true,
        retriesUsed,
        finalPatch: currentPatch,
        appliedPatch: currentApplied,
        verification,
        attemptLogs,
      };
    }

    const sanitizedErrorOutput = String(redact(verification.errorOutput || verification.errorMessage || "Verification failed", secrets));
    attemptLogs.push({
      attempt,
      failedCheck: verification.failedCheck?.name || null,
      failureCode: verification.failureCode,
      errorOutput: sanitizedErrorOutput,
    });

    await logger?.emitEvent({
      runId,
      step: LogSteps.VERIFY_CODE,
      status: "FAILED",
      message: verification.errorMessage || "Verification check failed",
      duration: Date.now() - verifyStart,
      metadata: {
        attempt,
        failedCheck: verification.failedCheck?.name || null,
        failureCode: verification.failureCode,
      },
    });

    if (attempt >= maxRetries) {
      break;
    }

    const nextAttempt = attempt + 1;
    retriesUsed = nextAttempt;
    const retryStart = Date.now();

    await logger?.emitEvent({
      runId,
      step: LogSteps.RETRY,
      status: "RUNNING",
      message: `Retrying patch generation (${nextAttempt}/${maxRetries}) after ${verification.failedCheck?.name || "verification"} failure`,
      metadata: {
        retry: nextAttempt,
        maxRetries,
        failedCheck: verification.failedCheck?.name || null,
      },
    });

    try {
      if (killSwitch) {
        await killSwitch.assertActive({ runId, projectId: project.id || run.projectId, project, signal });
      }

      const nextPatch = await generatePatchFn({
        backendClient,
        runId,
        task,
        conventions: contextData.conventions,
        repoTree: contextData.repoTree,
        contextFiles: contextData.contextFiles,
        previousPatch: currentPatch.patch,
        errorOutput: sanitizedErrorOutput,
        attempt: nextAttempt,
        maxTokens: config.ai.maxTokens,
        model: project.model,
        logger,
      });

      costCalculator?.recordAttempt(nextAttempt, nextPatch.usage, { model: nextPatch.model });

      // Reset workspace to base commit before validating & applying corrected patch
      await resetWorkspaceToBase({ git, baseSha });

      const prepared = await validateAndPreparePatch({
        workspaceDir,
        patchInput: nextPatch,
        maxChangedFiles: project.maxFiles ?? config.patch.maxChangedFiles,
        maxChangedLines: project.maxLines ?? config.patch.maxChangedLines,
        allowLockfileChanges: config.patch.allowLockfileChanges,
        forbiddenPaths: project.forbiddenPaths || [],
      });

      const applied = await applyPreparedPatch({ prepared, git, logger });
      currentPatch = nextPatch;
      currentApplied = applied;

      await logger?.emitEvent({
        runId,
        step: LogSteps.RETRY,
        status: "SUCCEEDED",
        message: `Applied corrected patch for retry ${nextAttempt}/${maxRetries}`,
        duration: Date.now() - retryStart,
        metadata: {
          retry: nextAttempt,
          changedFiles: applied.changedFiles.map((f) => f.path),
        },
      });
    } catch (retryErr) {
      await logger?.emitEvent({
        runId,
        step: LogSteps.RETRY,
        status: "FAILED",
        message: `Retry ${nextAttempt}/${maxRetries} failed: ${retryErr?.message || String(retryErr)}`,
        duration: Date.now() - retryStart,
        metadata: {
          retry: nextAttempt,
          code: retryErr?.code,
        },
      });

      // Non-retryable patch/safety/kill-switch failures should stop immediately
      if (retryErr instanceof WorkerError && !retryErr.retryable) {
        await markNeedsHuman({
          runId,
          task,
          project,
          run,
          backendClient,
          attemptLogs: [
            ...attemptLogs,
            {
              attempt: nextAttempt,
              failureCode: retryErr.code,
              errorOutput: String(redact(retryErr.message, secrets)),
            },
          ],
          logger,
        });
        throw retryErr;
      }
    }
  }

  // All attempts exhausted -> mark run and task NEEDS_HUMAN
  await markNeedsHuman({
    runId,
    task,
    project,
    run,
    backendClient,
    attemptLogs,
    logger,
  });

  const lastLog = attemptLogs[attemptLogs.length - 1];
  throw new WorkerError(
    lastLog?.failureCode || ErrorCodes.TEST_FAILED,
    `Verification failed after ${maxRetries} retries; run marked NEEDS_HUMAN`,
    {
      retryable: false,
      details: {
        needsHuman: true,
        retriesUsed,
        attemptLogs,
      },
    },
  );
}

async function markNeedsHuman({ runId, task, project, run, backendClient, attemptLogs, logger }) {
  const taskId = task?.id || task?._id || task?.taskId;
  const redactedLogs = attemptLogs.map((entry) => ({
    ...entry,
    errorOutput: String(redact(entry.errorOutput || "")),
  }));

  if (backendClient && runId) {
    try {
      await backendClient.updateRunStatus(runId, {
        status: RunStatuses.NEEDS_HUMAN,
        errorMessage: redactedLogs[redactedLogs.length - 1]?.errorOutput || "Verification exhausted retries",
        failureLogs: redactedLogs,
      });
    } catch (err) {
      logger?.warn("Failed to update run status to NEEDS_HUMAN", { runId, error: err?.message });
    }
  }

  if (backendClient && taskId) {
    try {
      await backendClient.updateTaskStatus(taskId, {
        status: TaskStatuses.NEEDS_HUMAN,
        projectId: project?.id || run?.projectId,
        runId,
      });
    } catch (err) {
      logger?.warn("Failed to update task status to NEEDS_HUMAN", { taskId, error: err?.message });
    }
  }
}
