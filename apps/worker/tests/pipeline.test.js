import test from "node:test";
import assert from "node:assert/strict";
import { executeWithRetries } from "../src/pipeline/retry.js";
import { getCheckCommands, runChecks } from "../src/pipeline/checks.js";
import { getBranchName } from "../src/pipeline/git.js";
import {
  parseGitHubRepository,
  assertRepositoryAllowed,
} from "../src/pipeline/clone.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("retries failed verification only up to the configured two corrections", async () => {
  let generated = 0;
  const result = await executeWithRetries({
    runId: "run-1",
    task: { id: "task-1" },
    context: { conventions: "", repoTree: [], contextFiles: [] },
    redis: { get: async () => null },
    logger: async () => {},
    maxRetries: 2,
    maxTokens: 100,
    generate: async () => {
      generated += 1;
      return {
        summary: "implement",
        operations: [
          { action: "create", path: "src/index.js", content: "export {};\n" },
        ],
      };
    },
    apply: async () => ({ files: ["src/index.js"] }),
    verify: async () => ({
      passed: false,
      results: [{ step: "test", exitCode: 1 }],
      errorOutput: "test failed",
    }),
  });

  assert.equal(generated, 3);
  assert.equal(result.passed, false);
  assert.equal(result.attempts.length, 3);
});

test("does not retry generation/apply schema failures", async () => {
  let calls = 0;
  await assert.rejects(
    executeWithRetries({
      runId: "run-1",
      task: { id: "task-1" },
      context: { conventions: "", repoTree: [], contextFiles: [] },
      redis: { get: async () => null },
      logger: async () => {},
      maxRetries: 2,
      generate: async () => {
        calls += 1;
        return {
          summary: "valid shape",
          operations: [
            { action: "create", path: "file.js", content: "export {};\n" },
          ],
        };
      },
      apply: async () => {
        throw new Error("apply rejected");
      },
      verify: async () => ({ passed: true, results: [] }),
    }),
  );
  assert.equal(calls, 1);
});

test("uses configured checks in installation, lint, test, build order", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "autodev-checks-"));
  try {
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: {} }),
    );
    const commands = await getCheckCommands(root, {
      checks: {
        install: "npm ci",
        lint: "npm run lint",
        test: "npm test",
        build: "npm run build",
      },
    });
    assert.deepEqual(
      commands.map(({ name }) => name),
      ["install", "lint", "test", "build"],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("does not pass verification when no real check is configured", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "autodev-no-checks-"));
  try {
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: {} }),
    );
    const result = await runChecks({
      repositoryPath: root,
      project: {},
      execute: async () => {
        throw new Error("No command should run");
      },
      logger: async () => {},
    });
    assert.equal(result.passed, false);
    assert.equal(result.needsHuman, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("validates GitHub URLs and creates task-specific non-main branches", () => {
  assert.equal(
    parseGitHubRepository("https://github.com/acme/demo.git"),
    "acme/demo",
  );
  assert.throws(() =>
    parseGitHubRepository("https://attacker.example/acme/demo"),
  );
  assert.throws(() =>
    parseGitHubRepository("https://token@github.com/acme/demo"),
  );
  assert.throws(() =>
    assertRepositoryAllowed("https://github.com/acme/demo", []),
  );
  assert.equal(
    getBranchName({ identifier: "T-001", title: "Fix login bug" }),
    "autodev/T-001-fix-login-bug",
  );
});
