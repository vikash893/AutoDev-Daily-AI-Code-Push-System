import { randomUUID } from "node:crypto";
import { getRedisClient } from "../config/redis.js";

const MAX_MEMORY_CACHE_ENTRIES = 1000;
const memoryCache = new Map();
const memoryLocks = new Map();

const RELEASE_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

function setMemoryEntry(key, value, ttlMs) {
  if (memoryCache.size >= MAX_MEMORY_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

export async function cacheGetJson(key) {
  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.get(`autodev:cache:${key}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      // Fallback transparently to memory cache
    }
  }

  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value;
}

export async function cacheSetJson(key, value, ttlSeconds = 30) {
  const ttlMs = Math.max(1, ttlSeconds) * 1000;
  setMemoryEntry(key, value, ttlMs);

  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.set(
        `autodev:cache:${key}`,
        JSON.stringify(value),
        "EX",
        Math.max(1, Math.round(ttlSeconds)),
      );
    } catch {
      // Non-fatal cache write failure
    }
  }
}

export async function cacheDel(key) {
  memoryCache.delete(key);
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.del(`autodev:cache:${key}`);
    } catch {
      // Ignore transient Redis errors
    }
  }
}

export async function cacheDelPrefix(prefix) {
  for (const key of memoryCache.keys()) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }

  const redis = getRedisClient();
  if (redis) {
    try {
      let cursor = "0";
      const pattern = `autodev:cache:${prefix}*`;
      do {
        const [nextCursor, keys] = await redis.scan(
          cursor,
          "MATCH",
          pattern,
          "COUNT",
          100,
        );
        cursor = nextCursor;
        if (keys.length) {
          await redis.del(...keys);
        }
      } while (cursor !== "0");
    } catch {
      // Ignore transient Redis errors
    }
  }
}

export async function invalidateUserCaches(userId) {
  const uid = String(userId || "");
  if (!uid) return;
  await Promise.all([
    cacheDelPrefix(`dashboard:${uid}`),
    cacheDelPrefix(`repos:${uid}`),
    cacheDelPrefix(`tasks:${uid}`),
    cacheDelPrefix(`schedules:${uid}`),
  ]);
}

export async function acquireDistributedLock(lockName, ttlMs = 15000) {
  const token = randomUUID();
  const redisKey = `autodev:distlock:${lockName}`;
  const redis = getRedisClient();

  if (redis) {
    try {
      const ok = await redis.set(redisKey, token, "PX", ttlMs, "NX");
      if (ok !== "OK") return null;
      return {
        token,
        backend: "redis",
        release: async () => {
          try {
            await redis.eval(RELEASE_LOCK_LUA, 1, redisKey, token);
          } catch {
            // Lock expires via PX TTL if Redis disconnects
          }
        },
      };
    } catch {
      // Fall through to in-memory lock
    }
  }

  const existing = memoryLocks.get(lockName);
  if (existing && existing.expiresAt > Date.now()) {
    return null;
  }
  memoryLocks.set(lockName, { token, expiresAt: Date.now() + ttlMs });
  return {
    token,
    backend: "memory",
    release: async () => {
      const current = memoryLocks.get(lockName);
      if (current?.token === token) {
        memoryLocks.delete(lockName);
      }
    },
  };
}
