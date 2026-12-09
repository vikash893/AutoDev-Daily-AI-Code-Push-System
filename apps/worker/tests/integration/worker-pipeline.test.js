import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { generatePatch } from "../../src/pipeline/generate.js";
import { applyPatch } from "../../src/pipeline/patch.js";

test("AI contract response validates and applies to an isolated worktree", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "autodev-integration-"));
  const requestBodies = [];
  try {
    const patch = await generatePatch(
      {
        runId: "run-integration",
        task: { id: "task-1", title: "Add module" },
        conventions: "ES modules",
        repoTree: ["src"],
        contextFiles: [],
        attempt: 1,
        maxTokens: 100,
      },
      {
        apiUrl: "http://ai.test",
        serviceToken: "internal-token",
        fetchImpl: async (url, init) => {
          assert.equal(url, "http://ai.test/api/v1/internal/ai/generate-patch");
          requestBodies.push(JSON.parse(init.body));
          return new Response(
            JSON.stringify({
              patch: {
                summary: "Add module",
                operations: [
                  {
                    action: "create",
                    path: "src/new.js",
                    content: "export const ready = true;\n",
                  },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        },
      },
    );
    const applied = await applyPatch(root, patch);
    assert.deepEqual(applied.files, ["src/new.js"]);
    assert.equal(
      await readFile(path.join(root, "src", "new.js"), "utf8"),
      "export const ready = true;\n",
    );
    assert.equal(requestBodies[0].runId, "run-integration");
    assert.equal(requestBodies[0].attempt, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
