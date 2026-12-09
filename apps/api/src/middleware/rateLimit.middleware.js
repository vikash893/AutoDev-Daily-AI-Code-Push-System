import { RateLimitError } from "@autodev/shared";
import { getRedisClient } from "../config/redis.js";

const REDIS_RATE_LIMIT_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local pttl = redis.call("PTTL", KEYS[1])
return { current, pttl }
`;

export function createRateLimiter({
  windowMs = 60_000,
  maxRequests = 120,
  keyPrefix = "global",
} = {}) {
  const buckets = new Map();

  // Periodic cleanup of expired in-memory fallback buckets
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of buckets.entries()) {
      if (record.resetAt <= now) buckets.delete(key);
    }
  }, windowMs);
  cleanup.unref?.();

  async function incrementCounter(key) {
    const redis = getRedisClient();
    if (redis) {
      try {
        const [count, pttl] = await redis.eval(
          REDIS_RATE_LIMIT_LUA,
          1,
          `autodev:ratelimit:${key}`,
          windowMs,
        );
        return {
          count: Number(count),
          resetAfterMs: pttl > 0 ? Number(pttl) : windowMs,
        };
      } catch {
        // Fallback transparently to local memory bucket
      }
    }

    const now = Date.now();
    let record = buckets.get(key);
    if (!record || record.resetAt <= now) {
      record = { count: 0, resetAt: now + windowMs };
      buckets.set(key, record);
    }
    record.count += 1;
    return {
      count: record.count,
      resetAfterMs: Math.max(1000, record.resetAt - now),
    };
  }

  return async function rateLimiter(req, res, next) {
    try {
      const identifier =
        req.user?._id?.toString() ||
        req.ip ||
        req.headers["x-forwarded-for"] ||
        "anonymous";
      const key = `${keyPrefix}:${identifier}`;
      const { count, resetAfterMs } = await incrementCounter(key);

      const remaining = Math.max(0, maxRequests - count);
      res.setHeader("X-RateLimit-Limit", String(maxRequests));
      res.setHeader("X-RateLimit-Remaining", String(remaining));

      if (count > maxRequests) {
        const retryAfterSec = Math.ceil(resetAfterMs / 1000);
        res.setHeader("Retry-After", String(retryAfterSec));
        return next(
          new RateLimitError(
            `Rate limit exceeded. Try again in ${retryAfterSec} seconds.`,
          ),
        );
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export const authRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 25,
  keyPrefix: "auth",
});

export const apiRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 240,
  keyPrefix: "api",
});
