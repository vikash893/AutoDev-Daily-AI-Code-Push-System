import test from "node:test";
import assert from "node:assert/strict";
import { executeRun } from "../src/runner.js";

test("dry run verifies and reports success without publishing or completing the task", async () => {
  const updates = [];
  const events = [];
  let cleaned = false;
  const redis = {
    get: async () => "run-1",
    set: async () => "OK",
    eval: async () => 1,
  };
  const result = await executeRun(
    {
      runId: "run-1",
      task: {
        id: "task-1",
        title: "Test task",
        status: "TODO",
        dependencies: [],
      },
      project: {
        id: "project-1",
        active: true,
        repositoryUrl: "https://github.com/acme/demo",
      },
    },
    {
      config: {
        githubRepositoryAllowlist: ["acme/demo"],
        githubToken: undefined,
        workspaceRoot: undefined,
        maxContextTokens: 100,
        maxRetries: 2,
        maxChangedFiles: 20,
        maxChangedLines: 2000,
        maxChangedBytes: 1000,
        dryRun: true,
        apiUrl: "http://localhost:4000",
        serviceToken: "worker-token",
      },
      redis,
      backend: {
        updateRun: async (_runId, status, details) =>
          updates.push({ status, details }),
        emitLog: async (_runId, event) => events.push(event),
      },
      docker: {},
      cloneRepository: async () => ({
        repositoryPath: "unused",
        cleanup: async () => {
          cleaned = true;
        },
      }),
      buildContext: async () => ({
        repoTree: [],
        contextFiles: [],
        conventions: "",
      }),
      generatePatch: async () => ({
        summary: "Implement task",
        operations: [
          { action: "create", path: "src/app.js", content: "export {};\n" },
        ],
      }),
      applyPatch: async () => ({ files: ["src/app.js"] }),
      runChecks: async () => ({
        passed: true,
        results: [{ step: "test", exitCode: 0 }],
        errorOutput: "",
      }),
    },
  );

  assert.equal(result.status, "SUCCEEDED");
  assert.equal(result.dryRun, true);
  assert.deepEqual(
    updates.map(({ status }) => status),
    ["RUNNING", "SUCCEEDED"],
  );
  assert.equal(updates[1].details.dryRun, true);
  assert.ok(!updates.some(({ details }) => details.taskStatus === "DONE"));
  assert.ok(events.some(({ step }) => step === "PICK_TASK"));
  assert.equal(cleaned, true);
});
