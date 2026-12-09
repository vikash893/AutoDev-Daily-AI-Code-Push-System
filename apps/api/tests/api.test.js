import test from "node:test";
import assert from "node:assert/strict";
import {
  computeUnifiedDiff,
  createSignedState,
  decryptSecret,
  encryptSecret,
  maskSecret,
  verifySignedState,
} from "@autodev/shared";
import app from "../src/app.js";
import { runSandboxedVerification } from "../src/services/sandbox.service.js";
import { computeNextRunDate } from "../src/services/scheduler.service.js";

test("AES-256-GCM encryption, masking, and OAuth signed state validation work round-trip", () => {
  const secretKey = "unit-test-master-encryption-secret-key";
  const rawToken = "ghp_1234567890abcdefghijklmnopqrstuvwxyz";
  const encrypted = encryptSecret(rawToken, secretKey);
  assert.notEqual(encrypted, rawToken);
  assert.ok(encrypted.startsWith("v1:"));
  assert.equal(decryptSecret(encrypted, secretKey), rawToken);
  assert.equal(maskSecret(rawToken), "ghp_••••wxyz");

  const state = createSignedState(
    { provider: "github", mode: "login" },
    secretKey,
  );
  const verified = verifySignedState(state, secretKey);
  assert.equal(verified.provider, "github");
  assert.equal(verified.mode, "login");
  assert.throws(() => verifySignedState(`${state}tampered`, secretKey));
});

test("unified diff generator produces accurate additions and deletions", () => {
  const { diff, additions, deletions } = computeUnifiedDiff(
    "src/index.js",
    "const a = 1;\nconst b = 2;\n",
    "const a = 1;\nconst b = 42;\nexport { a, b };\n",
  );
  assert.ok(diff.includes("--- a/src/index.js"));
  assert.ok(diff.includes("+++ b/src/index.js"));
  assert.ok(additions >= 2);
  assert.ok(deletions >= 1);
});

test("isolated verification sandbox catches syntax errors and leaked secrets while passing clean files", async () => {
  const cleanResult = await runSandboxedVerification({
    files: [
      {
        path: "src/math.js",
        action: "create",
        newContent: "export function add(a, b) {\n  return a + b;\n}\n",
      },
      {
        path: "package.json",
        action: "modify",
        newContent: '{"name":"demo","version":"1.0.0"}\n',
      },
    ],
  });
  assert.equal(cleanResult.passed, true);

  const brokenSyntaxResult = await runSandboxedVerification({
    files: [
      {
        path: "src/broken.js",
        action: "create",
        newContent: "export function broken( {\n  return 1;\n}\n",
      },
    ],
  });
  assert.equal(brokenSyntaxResult.passed, false);
  assert.match(brokenSyntaxResult.errorOutput, /syntax-and-compile/);

  const leakedSecretResult = await runSandboxedVerification({
    files: [
      {
        path: "src/config.js",
        action: "create",
        newContent:
          'export const token = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890";\n',
      },
    ],
  });
  assert.equal(leakedSecretResult.passed, false);
  assert.match(leakedSecretResult.errorOutput, /secret-scan/);
});

test("scheduler interval math accurately computes minute, hour, and day intervals", () => {
  const start = new Date("2026-12-09T12:00:00.000Z");
  assert.equal(
    computeNextRunDate(start, 30, "minutes").toISOString(),
    "2026-12-09T12:30:00.000Z",
  );
  assert.equal(
    computeNextRunDate(start, 6, "hours").toISOString(),
    "2026-12-09T18:00:00.000Z",
  );
  assert.equal(
    computeNextRunDate(start, 2, "days").toISOString(),
    "2026-12-11T12:00:00.000Z",
  );
});

test("API Express app serves /health, OAuth provider status, and blocks unauthenticated protected routes", async () => {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.service, "api");

    const providersRes = await fetch(`${base}/api/v1/auth/providers`);
    assert.equal(providersRes.status, 200);
    const providers = await providersRes.json();
    assert.ok("github" in providers.providers);
    assert.ok("google" in providers.providers);

    const protectedRes = await fetch(`${base}/api/v1/tasks`);
    assert.equal(protectedRes.status, 401);

    const internalRes = await fetch(
      `${base}/api/v1/internal/worker/projects/active`,
    );
    assert.equal(internalRes.status, 401);
  } finally {
    server.close();
  }
});