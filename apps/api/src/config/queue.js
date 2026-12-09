import { Queue } from "bullmq";

let runQueue;

function redisConnection(url) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 6379),
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    ...(parsed.protocol === "rediss:" ? { tls: {} } : {}),
    ...(parsed.pathname.length > 1 ? { db: Number(parsed.pathname.slice(1)) } : {}),
  };
}

export async function initializeRunQueue() {
  if (!process.env.REDIS_URL) throw new Error("REDIS_URL is required");
  runQueue = new Queue("autodev-runs", {
    connection: redisConnection(process.env.REDIS_URL),
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: 1000,
      removeOnFail: 1000,
    },
  });
  await runQueue.waitUntilReady();
}

export function getRunQueue() {
  if (!runQueue) throw new Error("Run queue has not been initialized");
  return runQueue;
}

export async function closeRunQueue() {
  if (runQueue) {
    await runQueue.close();
    runQueue = undefined;
  }
}
