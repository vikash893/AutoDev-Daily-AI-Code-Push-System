import "dotenv/config";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createBackendClient } from "./backend.js";
import { loadConfig } from "./config.js";
import { cloneRepository } from "./pipeline/clone.js";
import { buildContext } from "./pipeline/context.js";
import { generatePatch } from "./pipeline/generate.js";
import { applyPatch } from "./pipeline/patch.js";
import { executeWithRetries } from "./pipeline/retry.js";
import { runChecks } from "./pipeline/checks.js";
import { publishBranch } from "./pipeline/git.js";
import { createPullRequest } from "./pipeline/pullRequest.js";
import {
  createDockerClient,
  assertDockerAvailable,
  assertSandboxImageAvailable,
} from "./sandbox/docker.js";
import { executeInSandbox } from "./sandbox/executor.js";
import { acquireProjectLock } from "./safety/lock.js";
import {
  assertWorkerEnabled,
  CONTROL_CHANNEL,
  PAUSE_KEY,
} from "./safety/killSwitch.js";
import { assertClaimedTaskEligible } from "./pipeline/picker.js";
import { createLogger } from "./utils/logger.js";
import { redact } from "./utils/redact.js";
import {
  createRedisConnection,
  createRunQueue,
  createRunWorker,
  processRunJob,
} from "./queue.js";
import { startScheduler } from "./scheduler.js";

function errorDetails(error) {
  return {
    code: error.code || "WORKER_ERROR",
    message: redact(error.message),
  };
}

export async function executeRun(payload, dependencies) {
  const { config, backend, redis, docker } = dependencies;
  const { runId, task, project } = assertClaimedTaskEligible(payload);
  const logger = createLogger({ runId, backend });
  let releaseProjectLock;
  let checkout;
  let terminalStatusReported = false;

  try {
    await assertWorkerEnabled(redis);
    releaseProjectLock = await acquireProjectLock(redis, project.id, runId, {
      onRenewError: (error) => {
        console.error(
          JSON.stringify({
            runId,
            level: "error",
            message: `Project lock renewal failed: ${redact(error.message)}`,
          }),
        );
      },
    });
    if (!releaseProjectLock) {
      await backend.updateRun(runId, "QUEUED", { reason: "project_locked" });
      terminalStatusReported = true;
      return { status: "QUEUED", reason: "project_locked" };
    }
    const ensureRunActive = async () => {
      await assertWorkerEnabled(redis);
      await releaseProjectLock.assertHeld();
    };

    await backend.updateRun(runId, "RUNNING", {
      startedAt: new Date().toISOString(),
    });
    await logger("PICK_TASK", "Task accepted for execution", {
      taskId: task.id,
      projectId: project.id,
      priority: task.priority,
    });
    await logger("CLONE_REPOSITORY", "Cloning authorized project repository", {
      projectId: project.id,
    });
    checkout = await (dependencies.cloneRepository || cloneRepository)(
      project,
      {
        allowlist: config.githubRepositoryAllowlist,
        token: config.githubToken,
        root: config.workspaceRoot,
      },
    );

    await ensureRunActive();
    await logger("BUILD_CONTEXT", "Building bounded repository context", {
      taskId: task.id,
    });
    const context = await (dependencies.buildContext || buildContext)(
      checkout.repositoryPath,
      task,
      {
        maxTokens: config.maxContextTokens,
      },
    );
    await logger("BUILD_CONTEXT", "Repository context ready", {
      files: context.contextFiles.map(({ path }) => path),
      tokenEstimate: context.tokenEstimate,
      warnings: context.warnings,
    });

    const verification = await executeWithRetries({
      runId,
      task,
      context,
      redis,
      logger,
      maxRetries: config.maxRetries,
      maxTokens: config.maxContextTokens,
      ensureActive: ensureRunActive,
      generate: (input) =>
        (dependencies.generatePatch || generatePatch)(input, {
          apiUrl: config.apiUrl,
          serviceToken: config.serviceToken,
        }),
      apply: (patch) =>
        (dependencies.applyPatch || applyPatch)(
          checkout.repositoryPath,
          patch,
          {
            maxChangedFiles: config.maxChangedFiles,
            maxChangedLines: config.maxChangedLines,
            maxChangedBytes: config.maxChangedBytes,
          },
        ),
      verify: () =>
        (dependencies.runChecks || runChecks)({
          repositoryPath: checkout.repositoryPath,
          project,
          logger,
          ensureActive: ensureRunActive,
          execute: (repositoryPath, command) =>
            (dependencies.executeInSandbox || executeInSandbox)(
              repositoryPath,
              command,
              {
                docker,
                config,
                image: config.sandboxImage,
                shouldCancel: ensureRunActive,
              },
            ),
        }),
    });
    await ensureRunActive();

    if (!verification.passed) {
      const failures = verification.attempts.flatMap(
        ({ verification: result }) =>
          result.results.filter((check) => check.exitCode !== 0),
      );
      await checkout.cleanup();
      checkout = undefined;
      await logger(
        "VERIFY_CODE",
        "Run needs human review after verification failures",
        {
          failedCheckCount: failures.length,
        },
        "error",
      );
      await backend.updateRun(runId, "NEEDS_HUMAN", {
        failure: {
          code: "VERIFICATION_FAILED",
          message:
            "Verification failed after the configured correction attempts",
          checks: failures,
        },
        attempts: verification.attempts,
      });
      terminalStatusReported = true;
      return { status: "NEEDS_HUMAN", verification };
    }

    if (config.dryRun) {
      await checkout.cleanup();
      checkout = undefined;
      await logger(
        "PUSH_TO_GITHUB",
        "DRY_RUN enabled; branch push and pull request skipped",
      );
      await backend.updateRun(runId, "SUCCEEDED", {
        dryRun: true,
        summary: redact(verification.finalPatch.summary),
        changedFiles: verification.changedFiles,
        verification: verification.attempts,
        completedAt: new Date().toISOString(),
      });
      terminalStatusReported = true;
      return { status: "SUCCEEDED", dryRun: true, verification };
    }

    await ensureRunActive();
    const branch = await publishBranch({
      repositoryPath: checkout.repositoryPath,
      project,
      task,
      files: verification.changedFiles,
      githubToken: config.githubToken,
      allowlist: config.githubRepositoryAllowlist,
      logger,
      ensureActive: ensureRunActive,
    });
    await logger("CREATE_PULL_REQUEST", "Creating pull request", {
      branch: branch.branch,
      fileCount: branch.files.length,
    });
    const pullRequest = await createPullRequest({
      project,
      branch: branch.branch,
      baseBranch: branch.baseBranch,
      task,
      summary: redact(verification.finalPatch.summary),
      files: branch.files,
      verification,
      runId,
      githubToken: config.githubToken,
      allowlist: config.githubRepositoryAllowlist,
      ensureActive: ensureRunActive,
    });
    await logger("CREATE_PULL_REQUEST", "Pull request created", pullRequest);
    await checkout.cleanup();
    checkout = undefined;
    await backend.updateRun(runId, "SUCCEEDED", {
      dryRun: false,
      branch: branch.branch,
      pullRequest,
      summary: redact(verification.finalPatch.summary),
      changedFiles: branch.files,
      verification: verification.attempts,
      completedAt: new Date().toISOString(),
    });
    terminalStatusReported = true;
    return { status: "SUCCEEDED", branch, pullRequest, verification };
  } catch (error) {
    const status = error.code === "WORKER_KILLED" ? "CANCELLED" : "FAILED";
    let reportingError;
    try {
      if (!terminalStatusReported) {
        await backend.updateRun(runId, status, {
          failure: errorDetails(error),
          completedAt: new Date().toISOString(),
        });
      }
      await logger(status, error.message, errorDetails(error), "error");
    } catch (failure) {
      reportingError = failure;
      console.error(
        JSON.stringify({
          runId,
          level: "error",
          message: `Failed to report run failure: ${redact(failure.message)}`,
        }),
      );
    }
    if (reportingError) {
      throw new AggregateError(
        [error, reportingError],
        "Run failed and its failure status could not be reported",
        { cause: error },
      );
    }
    throw error;
  } finally {
    let cleanupError;
    try {
      if (checkout) await checkout.cleanup();
    } catch (error) {
      cleanupError = error;
    }
    try {
      if (releaseProjectLock) await releaseProjectLock();
    } catch (error) {
      cleanupError = cleanupError
        ? new AggregateError(
            [cleanupError, error],
            "Workspace cleanup and lock release failed",
          )
        : error;
    }
    if (cleanupError) throw cleanupError;
  }
}

export async function startWorker(options = {}) {
  const config = options.config || loadConfig();
  const redis = options.redis || createRedisConnection(config.redisUrl);
  const backend = options.backend || createBackendClient(config);
  const docker = options.docker || createDockerClient();
  let queueConnection;
  let workerConnection;
  let scheduleConnection;
  let control;
  let queue;
  let worker;
  let stopScheduler = () => {};
  try {
    await redis.ping();
    if (!config.githubRepositoryAllowlist.length) {
      throw new Error("GITHUB_REPOSITORY_ALLOWLIST is required");
    }
    if (!config.dryRun && !config.githubToken) {
      throw new Error("GITHUB_TOKEN is required when DRY_RUN=false");
    }
    await assertDockerAvailable();
    await assertSandboxImageAvailable(docker, config.sandboxImage);

    queueConnection = redis.duplicate();
    workerConnection = redis.duplicate();
    scheduleConnection = redis.duplicate();
    control = redis.duplicate();
    queue = createRunQueue(config.queueName, queueConnection);
    worker = createRunWorker(
      config.queueName,
      workerConnection,
      (job) =>
        processRunJob(job, {
          config,
          backend,
          redis,
          docker,
          executeInSandbox,
          executeRun,
        }),
      { concurrency: config.concurrency },
    );
    await control.subscribe(CONTROL_CHANNEL);
    if ((await redis.get(PAUSE_KEY)) === "1") {
      await worker.pause(true);
    }
    control.on("message", (_channel, message) => {
      if (!["pause", "resume"].includes(message)) return;
      const action = message === "pause" ? worker.pause(true) : worker.resume();
      action.catch((error) => {
        console.error(
          JSON.stringify({
            level: "error",
            event: "WORKER_CONTROL_ERROR",
            message: redact(error.message),
          }),
        );
      });
    });
    worker.on("failed", (job, error) => {
      console.error(
        JSON.stringify({
          runId: job?.data?.runId,
          level: "error",
          event: "QUEUE_JOB_FAILED",
          message: redact(error.message),
        }),
      );
      if (job?.data?.runId && error.code !== "WORKER_KILLED") {
        backend
          .updateRun(job.data.runId, "FAILED", {
            failure: {
              code: "QUEUE_JOB_FAILED",
              message: redact(error.message),
            },
            completedAt: new Date().toISOString(),
          })
          .catch((reportingError) => {
            console.error(
              JSON.stringify({
                runId: job.data.runId,
                level: "error",
                message: `Failed to report queue failure: ${redact(reportingError.message)}`,
              }),
            );
          });
      }
    });
    worker.on("error", (error) => {
      console.error(
        JSON.stringify({
          level: "error",
          event: "QUEUE_ERROR",
          message: redact(error.message),
        }),
      );
    });

    stopScheduler = await startScheduler({
      backend,
      queue,
      redis: scheduleConnection,
      logger: async (step, message, metadata = {}) => {
        console.log(JSON.stringify({ step, message, metadata }));
      },
      config,
    });

    let closing;
    const close = () => {
      if (!closing) {
        closing = (async () => {
          stopScheduler();
          await worker.close();
          await queue.close();
          await quitConnections([
            queueConnection,
            workerConnection,
            scheduleConnection,
            control,
            redis,
          ]);
        })();
      }
      return closing;
    };

    return { worker, queue, redis, close };
  } catch (error) {
    stopScheduler();
    const cleanupErrors = [];
    if (worker) {
      try {
        await worker.close();
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
    }
    if (queue) {
      try {
        await queue.close();
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
    }
    try {
      await quitConnections([
        queueConnection,
        workerConnection,
        scheduleConnection,
        control,
        redis,
      ]);
    } catch (cleanupError) {
      cleanupErrors.push(cleanupError);
    }
    if (cleanupErrors.length) {
      throw new AggregateError(
        [error, ...cleanupErrors],
        "Worker startup failed and cleanup also reported errors",
        { cause: error },
      );
    }
    throw error;
  }
}

async function quitConnections(connections) {
  const results = await Promise.allSettled(
    connections
      .filter((connection) => connection && connection.status !== "end")
      .map((connection) => connection.quit()),
  );
  const failures = results
    .filter((result) => result.status === "rejected")
    .map((result) => result.reason);
  if (failures.length) {
    throw new AggregateError(
      failures,
      "Failed to close worker Redis connections",
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  startWorker()
    .then(({ close }) => {
      const shutdown = () => {
        close().then(
          () => process.exit(0),
          (error) => {
            console.error(redact(error.stack || error.message));
            process.exit(1);
          },
        );
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    })
    .catch((error) => {
      console.error(redact(error.stack || error.message));
      process.exitCode = 1;
    });
}
