import { DelayedError, Queue, Worker } from "bullmq";
import IORedis from "ioredis";

export function createRedisConnection(redisUrl) {
  return new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  });
}

export function createRunQueue(name, connection) {
  return new Queue(name, {
    connection,
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: { age: 7 * 24 * 60 * 60, count: 10000 },
      removeOnFail: { age: 30 * 24 * 60 * 60, count: 10000 },
    },
  });
}

export function createRunWorker(name, connection, processor, options = {}) {
  return new Worker(name, processor, {
    connection,
    concurrency: options.concurrency || 2,
    lockDuration: options.lockDuration || 5 * 60 * 1000,
    stalledInterval: options.stalledInterval || 30000,
    maxStalledCount: 2,
  });
}

export async function enqueueRun(queue, payload) {
  if (!payload?.runId || !payload?.project?.id || !payload?.task?.id) {
    throw new Error("Run jobs require runId, project.id, and task.id");
  }
  return queue.add("run", payload, {
    jobId: String(payload.runId),
    removeOnComplete: { age: 7 * 24 * 60 * 60, count: 10000 },
  });
}

export async function processRunJob(job, dependencies) {
  const result = await dependencies.executeRun(job.data, dependencies);
  if (result.status === "QUEUED") {
    await job.moveToDelayed(
      Date.now() + dependencies.config.projectLockRetryMs,
      job.token,
    );
    throw new DelayedError();
  }
  return result;
}
