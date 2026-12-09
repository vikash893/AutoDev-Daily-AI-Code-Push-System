import IORedis from "ioredis";
import { getEnv } from "./env.js";

let redisClient = null;
let redisState = "disabled"; // disabled | connecting | connected | disconnected

export function createManagedRedisClient(redisUrl) {
  const client = new IORedis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 2500,
    retryStrategy(times) {
      // Exponential backoff capped at 30s so unavailable Redis never blocks Node event loop
      return Math.min(times * 1000, 30000);
    },
  });

  client.on("ready", () => {
    redisState = "connected";
  });
  client.on("close", () => {
    if (redisState !== "disabled") redisState = "disconnected";
  });
  client.on("error", () => {
    if (redisState !== "disabled") redisState = "disconnected";
  });

  return client;
}

export async function initRedis() {
  const env = getEnv();
  if (!env.redisEnabled || !env.redisUrl) {
    redisState = "disabled";
    return null;
  }

  if (!redisClient) {
    redisClient = createManagedRedisClient(env.redisUrl);
  }

  if (redisClient.status === "ready") {
    redisState = "connected";
    return redisClient;
  }

  try {
    redisState = "connecting";
    await redisClient.connect();
    await redisClient.ping();
    redisState = "connected";
    return redisClient;
  } catch {
    redisState = "disconnected";
    return null;
  }
}

export function getRedisClient() {
  if (redisClient && redisClient.status === "ready") {
    return redisClient;
  }
  return null;
}

export function getRedisStatus() {
  if (redisClient?.status === "ready") return "connected";
  return redisState;
}

export async function closeRedis() {
  if (redisClient) {
    const target = redisClient;
    redisClient = null;
    redisState = "disabled";
    try {
      await target.quit();
    } catch {
      target.disconnect();
    }
  }
}
