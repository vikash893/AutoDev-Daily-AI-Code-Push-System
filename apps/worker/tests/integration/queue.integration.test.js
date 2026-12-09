import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { ErrorCodes, RunStatuses, WorkerError } from "../../src/errors.js";
import { RunQueueConsumer } from "../../src/queue.js";

function createInMemoryRedis() {
  const store = new Map();
  return {
    store,
    async set(key, value, ...args) {
      if (args.includes("NX") && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    },
    async del(key) {
      return store.delete(key) ? 1 : 0;
    },
    async quit() {
      return "OK";
    },
  };
}

class FakeBullWorker {
  constructor(queueName, processor, opts) {
    this.queueName = queueName;
    this.processor = processor;
    this.opts = opts;
    this.handlers = new Map();
    this.closed = false;
  }
  on(event, fn) {
    this.handlers.set(event, fn);
  }
  async emit(event, ...args) {
    const fn = this.handlers.get(event);
    if (fn) await fn(...args);
  }
  async close() {
    this.closed = true;
  }
}

describe("Queue Consumer Integration", () => {
  it("consumes valid jobs, deduplicates via idempotency, handles UnrecoverableError, and shuts down gracefully", async () => {
    const redis = createInMemoryRedis();
    const updateRunStatus = vi.fn().mockResolvedValue({});
    const config = loadConfig({ WORKER_QUEUE_NAME: "autodev-test", WORKER_CONCURRENCY: "2" });

    const executeRun = vi.fn(async (jobData) => {
      if (jobData.runId === "run-invalid") {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, "Bad patch", { retryable: false });
      }
      if (jobData.runId === "run-transient") {
        throw new WorkerError(ErrorCodes.AI_API_ERROR, "Upstream 503", { retryable: true });
      }
      return { status: RunStatuses.SUCCEEDED, runId: jobData.runId };
    });

    const consumer = new RunQueueConsumer({
      config,
      redis,
      backendClient: { updateRunStatus },
      executeRun,
      WorkerClass: FakeBullWorker,
    });

    const worker = consumer.start();
    expect(worker.queueName).toBe("autodev-test");

    // 1. Valid job succeeds
    const res1 = await consumer.processJob({ id: "j1", data: { runId: "run-1", attempt: 1 }, opts: { attempts: 3 } });
    expect(res1.status).toBe(RunStatuses.SUCCEEDED);

    // 2. Duplicate delivery is skipped
    const dup = await consumer.processJob({ id: "j1-dup", data: { runId: "run-1", attempt: 1 }, opts: { attempts: 3 } });
    expect(dup).toEqual({ skipped: true, reason: "DUPLICATE_JOB", runId: "run-1" });
    expect(executeRun).toHaveBeenCalledTimes(1);

    // 3. Invalid payload fails validation
    await expect(consumer.processJob({ id: "j2", data: { attempt: 1 } })).rejects.toMatchObject({
      code: ErrorCodes.VALIDATION_ERROR,
    });

    // 4. Non-retryable error wraps as BullMQ UnrecoverableError
    await expect(
      consumer.processJob({ id: "j3", data: { runId: "run-invalid", attempt: 1 }, opts: { attempts: 3 } }),
    ).rejects.toMatchObject({ name: "UnrecoverableError" });

    // 5. Retryable error releases idempotency key so BullMQ retry can run
    await expect(
      consumer.processJob({
        id: "j4",
        data: { runId: "run-transient", attempt: 1 },
        attemptsMade: 0,
        opts: { attempts: 3 },
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.AI_API_ERROR });
    expect(redis.store.has("autodev:idempotency:run:run-transient:attempt:1")).toBe(false);

    // 6. Failed event reports terminal status when attempts exhausted
    await worker.emit(
      "failed",
      { id: "j3", data: { runId: "run-invalid" }, attemptsMade: 1, opts: { attempts: 3 } },
      { name: "UnrecoverableError", message: "Bad patch" },
    );
    expect(updateRunStatus).toHaveBeenCalledWith(
      "run-invalid",
      expect.objectContaining({ status: RunStatuses.FAILED }),
    );

    await consumer.shutdown();
    expect(worker.closed).toBe(true);
  });
});
