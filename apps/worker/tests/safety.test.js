import test from "node:test";
import assert from "node:assert/strict";
import { redact, redactObject } from "../src/utils/redact.js";
import {
  assertWorkerEnabled,
  setKillSwitch,
  setWorkerPaused,
} from "../src/safety/killSwitch.js";
import { scanForSecrets } from "../src/safety/secretScan.js";
import { loadConfig } from "../src/config.js";

test("redacts credentials from strings and structured log metadata", () => {
  assert.doesNotMatch(
    redact("Authorization: Bearer abcdefghijklmnop"),
    /abcdefghijklmnop/,
  );
  assert.deepEqual(
    redactObject({
      apiKey: "sensitive",
      token: "secret-value",
      tokenEstimate: 30,
      nested: { message: "ghp_abcdefghijklmnopqrstuvwxyz012345" },
    }),
    {
      apiKey: "[REDACTED]",
      token: "[REDACTED]",
      tokenEstimate: 30,
      nested: { message: "[REDACTED]" },
    },
  );
});

test("kill switch cancels execution and pause state can be resumed", async () => {
  const state = new Map();
  const messages = [];
  const redis = {
    get: async (key) => state.get(key) || null,
    set: async (key, value) => state.set(key, value),
    del: async (key) => state.delete(key),
    publish: async (_channel, message) => messages.push(message),
  };
  await setKillSwitch(redis, true);
  await assert.rejects(assertWorkerEnabled(redis), { code: "WORKER_KILLED" });
  await setKillSwitch(redis, false);
  await assertWorkerEnabled(redis);
  await setWorkerPaused(redis, true);
  await setWorkerPaused(redis, false);
  assert.deepEqual(messages, ["pause", "resume"]);
});

test("validates safety-critical config and defaults to dry run and no network", () => {
  const config = loadConfig({
    BACKEND_API_URL: "http://localhost:4000",
    REDIS_URL: "redis://localhost:6379",
    WORKER_SERVICE_TOKEN: "service-token",
  });
  assert.equal(config.dryRun, true);
  assert.equal(config.sandboxNetwork, "none");
  assert.throws(
    () =>
      loadConfig({
        BACKEND_API_URL: "http://localhost:4000",
        REDIS_URL: "redis://localhost:6379",
        WORKER_SERVICE_TOKEN: "service-token",
        MAX_RETRIES: "3",
      }),
    /between 0 and 2/,
  );
  assert.throws(
    () =>
      loadConfig({
        BACKEND_API_URL: "http://localhost:4000",
        REDIS_URL: "redis://localhost:6379",
        WORKER_SERVICE_TOKEN: "service-token",
        DRY_RUN: "maybe",
      }),
    /must be true or false/,
  );
  assert.throws(
    () =>
      loadConfig({
        BACKEND_API_URL: "http://backend.example.com",
        REDIS_URL: "redis://localhost:6379",
        WORKER_SERVICE_TOKEN: "service-token",
      }),
    /must use HTTPS outside localhost/,
  );
});

test("finds common secret formats without including secret values", () => {
  const results = scanForSecrets({
    "src/config.js": 'const token = "ghp_abcdefghijklmnopqrstuvwxyz012345";',
  });
  assert.deepEqual(results, [{ file: "src/config.js", type: "github_token" }]);
});
