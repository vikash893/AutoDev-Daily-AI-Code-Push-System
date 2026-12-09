import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createAiApp } from "../src/app.js";
import { generateCodePatch } from "../src/services/patch.service.js";
import { sha256 } from "../src/utils/json.js";

let server;
let baseUrl;
let prevProvider;
let prevToken;

before(async () => {
  prevProvider = process.env.AI_PROVIDER;
  prevToken = process.env.AI_SERVICE_TOKEN;
  process.env.AI_PROVIDER = "mock";
  process.env.AI_SERVICE_TOKEN = "test-ai-token";

  const app = createAiApp();
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (prevProvider === undefined) delete process.env.AI_PROVIDER;
  else process.env.AI_PROVIDER = prevProvider;
  if (prevToken === undefined) delete process.env.AI_SERVICE_TOKEN;
  else process.env.AI_SERVICE_TOKEN = prevToken;

  await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

test("GET /health reports ok and configured providers", async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.status, "ok");
  assert.equal(data.service, "ai");
  assert.ok(data.providers.includes("mock"));
});

test("AI endpoints enforce AI_SERVICE_TOKEN when configured", async () => {
  const res = await fetch(`${baseUrl}/api/v1/internal/ai/generate-patch`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ runId: "r1", task: { title: "Test" } }),
  });
  assert.equal(res.status, 401);
});

test("POST /api/v1/tasks/generate generates schema-valid backlog tasks", async () => {
  const res = await fetch(`${baseUrl}/api/v1/tasks/generate`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer test-ai-token",
    },
    body: JSON.stringify({
      prompt: "Add health check and logging",
      project: { projectName: "demo", repoOwner: "acme", repoName: "demo" },
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.tasks));
  assert.ok(data.tasks.length >= 1);
  assert.equal(data.tasks[0].taskId, "T-001");
  assert.ok(Array.isArray(data.tasks[0].acceptance) && data.tasks[0].acceptance.length >= 1);
});

test("POST /api/v1/internal/ai/generate-patch returns contract-compliant patch", async () => {
  const res = await fetch(`${baseUrl}/api/v1/internal/ai/generate-patch`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer test-ai-token",
    },
    body: JSON.stringify({
      runId: "run-123",
      task: { taskId: "T-001", title: "Fix math", description: "Fix add" },
      conventions: "ESM",
      repoTree: ["src/math.js"],
      contextFiles: [{ path: "src/math.js", content: "export const add = (a, b) => a - b;\n" }],
      previousPatch: null,
      errorOutput: null,
      attempt: 0,
      maxTokens: 4000,
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.operations));
  assert.ok(data.operations.length >= 1);
  assert.equal(typeof data.summary, "string");
  assert.equal(typeof data.patch, "string");
});

test("generateCodePatch auto-fills expectedHash for replace operations from contextFiles", async () => {
  const original = "export const x = 1;\n";
  const result = await generateCodePatch(
    {
      runId: "run-hash",
      task: { title: "Replace x" },
      contextFiles: [{ path: "src/x.js", content: original }],
    },
    {
      provider: {
        async run() {
          return {
            text: JSON.stringify({
              summary: "Replace x.js",
              operations: [{ action: "replace", path: "src/x.js", content: "export const x = 2;\n" }],
            }),
            provider: "custom",
            model: "custom-1",
            usage: { inputTokens: 10, outputTokens: 5 },
          };
        },
      },
    },
  );
  assert.equal(result.operations[0].expectedHash, sha256(original));
});
