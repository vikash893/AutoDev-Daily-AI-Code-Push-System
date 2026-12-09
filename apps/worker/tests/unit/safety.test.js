import { describe, expect, it, vi } from "vitest";
import { ErrorCodes } from "../../src/errors.js";
import { KillSwitch } from "../../src/safety/killSwitch.js";
import { ProjectLockManager } from "../../src/safety/lock.js";
import { createRedactor, redact } from "../../src/safety/redact.js";
import { assertNoSecrets, scanChanges, scanDiffForSecrets } from "../../src/safety/secretScan.js";

function createFakeRedis() {
  const store = new Map();
  return {
    store,
    async set(key, value, ...args) {
      const hasNx = args.includes("NX");
      if (hasNx && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    },
    async mget(...keys) {
      return keys.map((k) => store.get(k) ?? null);
    },
    async del(key) {
      return store.delete(key) ? 1 : 0;
    },
    async exists(key) {
      return store.has(key) ? 1 : 0;
    },
    async eval(_script, _numKeys, key, ownerToken, newTtl) {
      if (store.get(key) !== ownerToken) return 0;
      if (newTtl !== undefined) return 1;
      store.delete(key);
      return 1;
    },
  };
}

describe("Safety Modules", () => {
  describe("redact", () => {
    it("masks tokens, passwords, API keys, URLs, and registered env secrets", () => {
      const secretToken = "ghp_1234567890abcdefghijklmnopqrstuvwxyz";
      const customSecret = "my-super-secret-internal-key";
      const customRedact = createRedactor([customSecret]);

      const input = {
        url: "https://user:pass123@github.com/org/repo.git",
        authHeader: `Bearer ${secretToken}`,
        apiKey: "sk-proj-1234567890abcdefghijklmnop",
        internal: `header=${customSecret}`,
        nested: {
          password: "db-password-999",
          safe: "hello world",
        },
      };

      const sanitized = customRedact(input);
      const serialized = JSON.stringify(sanitized);

      expect(serialized).not.toContain("pass123");
      expect(serialized).not.toContain(secretToken);
      expect(serialized).not.toContain("sk-proj-1234567890abcdefghijklmnop");
      expect(serialized).not.toContain(customSecret);
      expect(serialized).not.toContain("db-password-999");
      expect(sanitized.nested.safe).toBe("hello world");
      expect(redact("AWS=AKIAIOSFODNN7EXAMPLE")).toContain("[REDACTED_AWS_KEY]");
    });
  });

  describe("secretScan", () => {
    it("detects private keys, GitHub tokens, AWS keys, and .env secrets", () => {
      const result = scanChanges({
        files: [
          {
            path: "src/config.js",
            content: [
              'const gh = "ghp_abcdefghijklmnopqrstuvwxyz123456";',
              'const aws = "AKIAIOSFODNN7EXAMPLE";',
              'const key = "-----BEGIN RSA PRIVATE KEY-----";',
            ].join("\n"),
          },
          {
            path: ".env.local",
            content: "JWT_SECRET=real_production_secret_value_123\n",
          },
        ],
      });

      expect(result.clean).toBe(false);
      const rules = result.findings.map((f) => f.rule);
      expect(rules).toContain("github_token");
      expect(rules).toContain("aws_access_key_id");
      expect(rules).toContain("private_key");
      expect(rules).toContain("env_file_secret");
    });

    it("ignores deleted lines in diffs and placeholder values in .env.example", () => {
      const diff = [
        "--- a/src/old.js",
        "+++ b/src/old.js",
        "@@ -1,2 +1,2 @@",
        '-const leaked = "ghp_abcdefghijklmnopqrstuvwxyz123456";',
        "+const safe = process.env.GITHUB_TOKEN;",
      ].join("\n");

      expect(scanDiffForSecrets(diff).clean).toBe(true);
      expect(
        scanChanges({
          files: [{ path: ".env.example", content: "JWT_SECRET=replace-with-a-long-random-secret\n" }],
        }).clean,
      ).toBe(true);
      expect(() =>
        assertNoSecrets({
          files: [{ path: "src/leak.js", content: 'export const k = "AIzaSyD1234567890abcdefghijklmnopqrstuv";' }],
        }),
      ).toThrowError(expect.objectContaining({ code: ErrorCodes.SECRET_DETECTED }));
    });
  });

  describe("ProjectLockManager", () => {
    it("prevents concurrent acquisition, refuses releasing another owner's lock, and releases safely in finally", async () => {
      const redis = createFakeRedis();
      const locks = new ProjectLockManager({ redis, ttlMs: 30_000, renewIntervalMs: 0 });

      const lease1 = await locks.acquire("proj-1", "run-1");
      await expect(locks.acquire("proj-1", "run-2")).rejects.toMatchObject({ code: ErrorCodes.LOCK_ERROR });

      // Simulate another worker holding a different owner token
      const releasedWrongOwner = await locks.release({ ...lease1, ownerToken: "wrong-owner", released: false });
      expect(releasedWrongOwner).toBe(false);
      expect(redis.store.has("autodev:lock:project:proj-1")).toBe(true);

      const releasedRightOwner = await locks.release(lease1);
      expect(releasedRightOwner).toBe(true);
      expect(redis.store.has("autodev:lock:project:proj-1")).toBe(false);

      // withLock guarantees release even when callback throws
      await expect(
        locks.withLock("proj-1", "run-3", async () => {
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");
      expect(redis.store.has("autodev:lock:project:proj-1")).toBe(false);
    });
  });

  describe("KillSwitch", () => {
    it("blocks execution on global pause, project pause, and run cancellation and terminates active handles", async () => {
      const redis = createFakeRedis();
      const killSwitch = new KillSwitch({ redis });
      const terminator = vi.fn();
      killSwitch.registerTerminator("run-99", terminator);

      await redis.set("autodev:killswitch:global", "true");
      await expect(killSwitch.assertActive({ runId: "run-99", projectId: "p1" })).rejects.toMatchObject({
        code: ErrorCodes.KILL_SWITCH_ACTIVE,
      });
      expect(terminator).toHaveBeenCalledTimes(1);

      await redis.del("autodev:killswitch:global");
      await redis.set("autodev:killswitch:project:p1", "1");
      await expect(killSwitch.assertActive({ runId: "run-100", projectId: "p1" })).rejects.toMatchObject({
        code: ErrorCodes.KILL_SWITCH_ACTIVE,
      });

      await redis.del("autodev:killswitch:project:p1");
      await redis.set("autodev:cancel:run:run-101", "true");
      await expect(killSwitch.assertActive({ runId: "run-101", projectId: "p1" })).rejects.toMatchObject({
        code: ErrorCodes.RUN_CANCELLED,
      });
    });
  });
});
