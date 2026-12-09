import { pathToFileURL } from "node:url";
import { UnrecoverableError, Worker } from "bullmq";
import IORedis from "ioredis";
import { jobSchema } from "@autodev/contracts/job.schema";
import { loadConfig, extractConfiguredSecrets } from "./config.js";
import { ErrorCodes, RunStatuses, WorkerError, isWorkerError } from "./errors.js";
import { createBackendClient } from "./utils/backendClient.js";
import { createLogger } from "./utils/logger.js";

const extendedJobSchema = jobSchema.passthrough();

/**
 * Validates an incoming BullMQ job payload using @autodev/contracts/job.schema.
 * @param {unknown} payload
 */
export function validateJobPayload(payload) {
  const result = extendedJobSchema.safeParse(payload);
  if (!result.success) {
    throw new WorkerError(ErrorCodes.VALIDATION_ERROR, `Invalid job payload: ${result.error.message}`, {
      retryable: false,
      details: { issues: result.error.issues },
    });
  }
  return result.data;
}

/**
 * Creates a BullMQ-compatible IORedis connection with error handling.
 * @param {string} redisUrl
 * @param {object} [logger]
 */
export function createRedisConnection(redisUrl, logger) {
  const connection = new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    retryStrategy(times) {
      const delay = Math.min(times * 500, 10_000);
      return delay;
    },
  });

  connection.on("error", (err) => {
    const wrapped = new WorkerError(
      ErrorCodes.REDIS_CONNECTION_ERROR,
      `Redis connection error: ${err?.message || String(err)}`,
      { retryable: true, cause: err },
    );
    logger?.error(wrapped.message, { code: wrapped.code });
  });

  return connection;
}

/**
 * BullMQ Worker consumer for AutoDev runs.
 * Only consumes backend-created jobs; never acts as a duplicate queue producer.
 */
export class RunQueueConsumer {
  /**
   * @param {object} options
   * @param {ReturnType<typeof loadConfig>} options.config
   * @param {(jobData: object, context: { job: object, signal: AbortSignal }) => Promise<unknown>} options.executeRun
   * @param {object} [options.redis]
   * @param {object} [options.backendClient]
   * @param {object} [options.logger]
   * @param {typeof Worker} [options.WorkerClass=Worker]
   */
  constructor(options) {
    this.config = options.config;
    this.executeRun = options.executeRun;
    this.logger =
      options.logger ||
      createLogger({
        level: this.config.logLevel,
        secrets: extractConfiguredSecrets(this.config),
      });
    this.backendClient = options.backendClient || createBackendClient(this.config, this.logger.redact);
    this.ownsRedis = !options.redis;
    this.redis = options.redis || createRedisConnection(this.config.redis.url, this.logger);
    this.WorkerClass = options.WorkerClass || Worker;
    this.worker = null;
    this.inFlightRuns = new Set();
    this.isShuttingDown = false;
    this.activeControllers = new Map();
  }

  getIdempotencyKey(jobData) {
    return `autodev:idempotency:run:${jobData.runId}:attempt:${jobData.attempt ?? 1}`;
  }

  /**
   * Acquires an atomic idempotency lock in Redis to prevent duplicate processing.
   */
  async claimIdempotency(jobData, ttlMs = 3_600_000) {
    if (this.inFlightRuns.has(jobData.runId)) {
      return false;
    }
    if (!this.redis || typeof this.redis.set !== "function") {
      return true;
    }
    const key = this.getIdempotencyKey(jobData);
    const result = await this.redis.set(key, String(Date.now()), "PX", ttlMs, "NX");
    return result === "OK";
  }

  async releaseIdempotencyForRetry(jobData) {
    if (!this.redis || typeof this.redis.del !== "function") return;
    try {
      await this.redis.del(this.getIdempotencyKey(jobData));
    } catch {
      // Best-effort cleanup so BullMQ retry can re-claim the attempt if needed.
    }
  }

  /**
   * Processes a single BullMQ job.
   * @param {object} job
   */
  async processJob(job) {
    if (this.isShuttingDown) {
      throw new WorkerError(ErrorCodes.RUN_CANCELLED, "Worker is shutting down", { retryable: true });
    }

    const jobData = validateJobPayload(job.data);
    const claimed = await this.claimIdempotency(jobData);
    if (!claimed) {
      this.logger.warn("Duplicate job delivery skipped via idempotency guard", {
        runId: jobData.runId,
        attempt: jobData.attempt,
        jobId: job.id,
      });
      return { skipped: true, reason: "DUPLICATE_JOB", runId: jobData.runId };
    }

    const controller = new AbortController();
    this.inFlightRuns.add(jobData.runId);
    this.activeControllers.set(jobData.runId, controller);

    try {
      this.logger.info("Processing run job", {
        runId: jobData.runId,
        attempt: jobData.attempt,
        jobId: job.id,
      });

      const result = await this.executeRun(jobData, {
        job,
        signal: controller.signal,
      });
      return result;
    } catch (err) {
      const retryable = isWorkerError(err) ? err.retryable : true;
      const attemptsConfigured = job.opts?.attempts ?? 1;
      const currentAttemptNum = (job.attemptsMade ?? 0) + 1;
      const willBullMqRetry = retryable && currentAttemptNum < attemptsConfigured;

      if (willBullMqRetry) {
        await this.releaseIdempotencyForRetry(jobData);
        throw err;
      }

      // Non-retryable errors (invalid patch, secret scan, kill switch, exhausted) must not loop in BullMQ.
      if (!retryable) {
        throw new UnrecoverableError(err?.message || "Unrecoverable worker failure");
      }
      throw err;
    } finally {
      this.inFlightRuns.delete(jobData.runId);
      this.activeControllers.delete(jobData.runId);
    }
  }

  /**
   * Starts the BullMQ Worker listener.
   */
  start() {
    if (this.worker) return this.worker;

    this.worker = new this.WorkerClass(
      this.config.queue.name,
      async (job) => this.processJob(job),
      {
        connection: this.redis,
        concurrency: this.config.queue.concurrency,
        lockDuration: this.config.queue.lockDurationMs,
        maxStalledCount: this.config.queue.maxStalledCount,
      },
    );

    this.worker.on("completed", (job, result) => {
      this.logger.info("Job completed", {
        jobId: job?.id,
        runId: job?.data?.runId,
        status: result?.status || RunStatuses.SUCCEEDED,
      });
    });

    this.worker.on("failed", async (job, err) => {
      const runId = job?.data?.runId;
      this.logger.error("Job failed", {
        jobId: job?.id,
        runId,
        attemptsMade: job?.attemptsMade,
        error: err?.message || String(err),
        code: isWorkerError(err) ? err.code : undefined,
      });

      if (runId && this.backendClient) {
        const attemptsAllowed = job?.opts?.attempts ?? 1;
        const exhausted = (job?.attemptsMade ?? 0) >= attemptsAllowed || err?.name === "UnrecoverableError";
        if (exhausted) {
          try {
            await this.backendClient.updateRunStatus(runId, {
              status: RunStatuses.FAILED,
              error: {
                code: isWorkerError(err) ? err.code : ErrorCodes.BACKEND_API_ERROR,
                message: String(this.logger.redact(err?.message || "Job failed")),
              },
            });
          } catch {
            // Runner already handles primary status updates; ignore secondary reporting failures.
          }
        }
      }
    });

    this.worker.on("stalled", (jobId) => {
      this.logger.warn("Job stalled in queue", { jobId, queue: this.config.queue.name });
    });

    this.worker.on("error", (err) => {
      this.logger.error("BullMQ worker error", {
        queue: this.config.queue.name,
        error: err?.message || String(err),
      });
    });

    this.logger.info("BullMQ worker started", {
      queue: this.config.queue.name,
      concurrency: this.config.queue.concurrency,
    });

    return this.worker;
  }

  /**
   * Gracefully drains active jobs and closes Redis connections.
   */
  async shutdown() {
    if (this.isShuttingDown) return;
    this.isShuttingDown = true;
    this.logger.info("Graceful shutdown initiated for worker queue", {
      inFlightCount: this.inFlightRuns.size,
    });

    if (this.worker) {
      const closePromise = this.worker.close();
      const timeoutPromise = new Promise((resolve) => {
        const timer = setTimeout(() => {
          for (const controller of this.activeControllers.values()) {
            controller.abort();
          }
          resolve();
        }, this.config.queue.shutdownTimeoutMs);
        if (typeof timer.unref === "function") timer.unref();
      });
      await Promise.race([closePromise, timeoutPromise]);
    }

    if (this.ownsRedis && this.redis && typeof this.redis.quit === "function") {
      try {
        await this.redis.quit();
      } catch {
        this.redis.disconnect?.();
      }
    }
  }
}

async function runStandaloneQueue() {
  await import("dotenv/config");
  const { executeRun } = await import("./runner.js");
  const config = loadConfig();
  const logger = createLogger({
    level: config.logLevel,
    secrets: extractConfiguredSecrets(config),
  });
  const backendClient = createBackendClient(config, logger.redact);
  logger.backendClient = backendClient;

  const consumer = new RunQueueConsumer({
    config,
    logger,
    backendClient,
    executeRun: (jobData, ctx) => executeRun(jobData, { config, logger, backendClient, redis: consumer.redis, signal: ctx.signal }),
  });

  consumer.start();

  const onSignal = async (sig) => {
    logger.info(`Received ${sig}, shutting down worker queue`);
    await consumer.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runStandaloneQueue().catch((err) => {
    console.error("Failed to start queue consumer:", err);
    process.exit(1);
  });
}
