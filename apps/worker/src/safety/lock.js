import crypto from "node:crypto";
import { ErrorCodes, WorkerError } from "../errors.js";

const RELEASE_IF_OWNER_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const RENEW_IF_OWNER_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

/**
 * Atomic distributed project lock supporting Redis SET NX PX (with Lua owner checks)
 * and optional backend lock delegation via backendClient.
 */
export class ProjectLockManager {
  /**
   * @param {object} [options]
   * @param {object | null} [options.redis=null]
   * @param {object | null} [options.backendClient=null]
   * @param {"redis" | "backend" | "hybrid"} [options.mode="redis"]
   * @param {number} [options.ttlMs=900000]
   * @param {number} [options.renewIntervalMs=60000]
   * @param {string} [options.keyPrefix="autodev:lock:project:"]
   */
  constructor(options = {}) {
    this.redis = options.redis || null;
    this.backendClient = options.backendClient || null;
    this.mode = options.mode || "redis";
    this.ttlMs = options.ttlMs ?? 900_000;
    this.renewIntervalMs = options.renewIntervalMs ?? 60_000;
    this.keyPrefix = options.keyPrefix || "autodev:lock:project:";
  }

  getKey(projectId) {
    return `${this.keyPrefix}${projectId}`;
  }

  /**
   * Acquires an atomic lock for a project.
   * @param {string} projectId
   * @param {string} runId
   * @param {number} [ttlMs]
   */
  async acquire(projectId, runId, ttlMs = this.ttlMs) {
    if (!projectId) {
      throw new WorkerError(ErrorCodes.LOCK_ERROR, "Cannot acquire lock without projectId");
    }

    const ownerToken = `${runId}:${crypto.randomUUID()}`;
    const lockKey = this.getKey(projectId);
    let redisAcquired = false;
    let backendAcquired = false;

    try {
      if (this.mode === "redis" || this.mode === "hybrid") {
        if (!this.redis) {
          throw new WorkerError(ErrorCodes.LOCK_ERROR, "Redis client is required for distributed lock mode", {
            retryable: true,
          });
        }
        const result = await this.redis.set(lockKey, ownerToken, "PX", ttlMs, "NX");
        if (result !== "OK") {
          throw new WorkerError(
            ErrorCodes.LOCK_ERROR,
            `Project "${projectId}" already has an active run lock`,
            {
              retryable: true,
              details: { projectId, runId },
            },
          );
        }
        redisAcquired = true;
      }

      if (this.mode === "backend" || this.mode === "hybrid") {
        if (!this.backendClient) {
          throw new WorkerError(ErrorCodes.LOCK_ERROR, "Backend client is required for backend lock mode");
        }
        await this.backendClient.acquireLock(projectId, runId, ownerToken, ttlMs);
        backendAcquired = true;
      }
    } catch (err) {
      if (redisAcquired && !backendAcquired) {
        await this.safeReleaseRedis(lockKey, ownerToken);
      }
      if (err instanceof WorkerError) {
        throw err;
      }
      throw new WorkerError(ErrorCodes.LOCK_ERROR, `Failed to acquire lock for project "${projectId}": ${err.message}`, {
        retryable: true,
        details: { projectId, runId },
        cause: err,
      });
    }

    const lease = {
      projectId,
      runId,
      ownerToken,
      lockKey,
      ttlMs,
      released: false,
      renewTimer: null,
    };

    if (redisAcquired && this.renewIntervalMs > 0 && this.renewIntervalMs < ttlMs) {
      lease.renewTimer = setInterval(async () => {
        if (lease.released) return;
        try {
          const renewed = await this.renew(lease);
          if (!renewed && lease.renewTimer) {
            clearInterval(lease.renewTimer);
            lease.renewTimer = null;
          }
        } catch {
          // Renewal failure will naturally allow TTL expiration if connection is lost.
        }
      }, this.renewIntervalMs);
      if (typeof lease.renewTimer.unref === "function") {
        lease.renewTimer.unref();
      }
    }

    return lease;
  }

  /**
   * Renews lock TTL only if this worker still owns the lock.
   */
  async renew(lease) {
    if (!lease || lease.released) return false;
    if ((this.mode === "redis" || this.mode === "hybrid") && this.redis) {
      const res = await this.redis.eval(RENEW_IF_OWNER_LUA, 1, lease.lockKey, lease.ownerToken, String(lease.ttlMs));
      return Number(res) === 1;
    }
    return true;
  }

  async safeReleaseRedis(lockKey, ownerToken) {
    if (!this.redis) return false;
    try {
      const res = await this.redis.eval(RELEASE_IF_OWNER_LUA, 1, lockKey, ownerToken);
      return Number(res) === 1;
    } catch {
      return false;
    }
  }

  /**
   * Releases the lock only if owned by `lease.ownerToken`.
   */
  async release(lease) {
    if (!lease || lease.released) return false;
    lease.released = true;
    if (lease.renewTimer) {
      clearInterval(lease.renewTimer);
      lease.renewTimer = null;
    }

    let released = true;
    if ((this.mode === "redis" || this.mode === "hybrid") && this.redis) {
      released = await this.safeReleaseRedis(lease.lockKey, lease.ownerToken);
    }

    if ((this.mode === "backend" || this.mode === "hybrid") && this.backendClient) {
      try {
        await this.backendClient.releaseLock(lease.projectId, lease.ownerToken);
      } catch {
        // Best-effort backend lock cleanup; TTL prevents permanent deadlock.
      }
    }

    return released;
  }

  /**
   * Acquires lock, executes callback, and guarantees release in finally.
   * @template T
   * @param {string} projectId
   * @param {string} runId
   * @param {(lease: object) => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async withLock(projectId, runId, fn) {
    const lease = await this.acquire(projectId, runId);
    try {
      return await fn(lease);
    } finally {
      await this.release(lease);
    }
  }
}
