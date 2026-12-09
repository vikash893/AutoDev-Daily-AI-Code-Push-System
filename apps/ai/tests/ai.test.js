import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createAiApp } from "../src/app.js";
import { resolveProvider } from "../src/providers/index.js";
import { detectTrivialTests, generateCodePatch } from "../src/services/patch.service.js";
import { computeTimeBoundSlots } from "../src/services/schedule.service.js";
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

test("computeTimeBoundSlots divides tasks across daily, interval, and window schedules", () => {
  const now = new Date("2026-12-09T02:00:00.000Z");

  const daily = computeTimeBoundSlots(
    { mode: "daily", totalDays: 3, dailyTime: "09:00", timezone: "Asia/Kolkata" },
    now,
  );
  assert.equal(daily.length, 3);
  assert.equal(daily[0].dayNumber, 1);
  // 09:00 IST is 03:30 UTC
  assert.equal(daily[0].scheduledAt, "2026-12-09T03:30:00.000Z");
  assert.equal(daily[1].scheduledAt, "2026-12-10T03:30:00.000Z");

  const interval = computeTimeBoundSlots(
    { mode: "interval", taskCount: 3, intervalMinutes: 15, startAt: "2026-12-09T10:00:00.000Z" },
    now,
  );
  assert.equal(interval.length, 3);
  assert.equal(interval[0].scheduledAt, "2026-12-09T10:00:00.000Z");
  assert.equal(interval[2].scheduledAt, "2026-12-09T10:30:00.000Z");

  const win = computeTimeBoundSlots({
    mode: "window",
    taskCount: 3,
    startAt: "2026-12-09T10:00:00.000Z",
    endAt: "2026-12-09T12:00:00.000Z",
  });
  assert.equal(win.map((w) => w.scheduledAt).join(","), "2026-12-09T10:00:00.000Z,2026-12-09T11:00:00.000Z,2026-12-09T12:00:00.000Z");
});

test("POST /api/v1/tasks/generate divides main task into scheduled subtasks when schedule is supplied", async () => {
  const res = await fetch(`${baseUrl}/api/v1/tasks/generate`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer test-ai-token",
    },
    body: JSON.stringify({
      prompt: "Build REST API with auth and tests",
      schedule: { mode: "interval", taskCount: 3, intervalMinutes: 10 },
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.tasks.length, 3);
  assert.equal(data.tasks[0].dayNumber, 1);
  assert.ok(data.tasks[0].scheduledAt);
  assert.equal(data.tasks[2].dayNumber, 3);
});

test("resolveProvider prioritizes Gemini when GOOGLE_AI_API_KEY or per-request apiKey is set", () => {
  const withEnv = resolveProvider({ env: { GOOGLE_AI_API_KEY: "AIzaTestKey123", OPENAI_API_KEY: "sk-test" } });
  assert.equal(withEnv.name, "gemini");

  const withUserKey = resolveProvider({ env: { AI_PROVIDER: "mock" }, apiKey: "AIzaUserKey123" });
  assert.equal(withUserKey.name, "gemini");
});

test("generateCodePatch repairs malformed JSON once and flags trivial test assertions", async () => {
  let calls = 0;
  const result = await generateCodePatch(
    {
      runId: "run-repair",
      task: { title: "Add test" },
      contextFiles: [],
    },
    {
      provider: {
        async run() {
          calls += 1;
          if (calls === 1) {
            return { text: "not valid json", provider: "gemini", model: "gemini-2.0-flash", usage: null };
          }
          return {
            text: JSON.stringify({
              summary: "Add unit test",
              operations: [
                {
                  action: "create",
                  path: "tests/sample.test.js",
                  content: "test('trivial', () => { expect(true).toBe(true); });",
                },
              ],
            }),
            provider: "gemini",
            model: "gemini-2.0-flash",
            usage: { inputTokens: 50, outputTokens: 25 },
          };
        },
      },
    },
  );
  assert.equal(calls, 2);
  assert.equal(result.warnings.length, 1);
  assert.equal(detectTrivialTests([{ action: "create", path: "tests/empty.test.js", content: "it('x', () => {})" }]).length, 1);
});
