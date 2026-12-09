import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import app from "../src/app.js";

let server;
let baseUrl;
let prevSecret;
let prevAiUrl;

before(async () => {
  prevSecret = process.env.INTERNAL_API_SECRET;
  prevAiUrl = process.env.AI_SERVICE_URL;
  process.env.INTERNAL_API_SECRET = "test-internal-secret";
  delete process.env.AI_SERVICE_URL;

  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (prevSecret === undefined) delete process.env.INTERNAL_API_SECRET;
  else process.env.INTERNAL_API_SECRET = prevSecret;
  if (prevAiUrl === undefined) delete process.env.AI_SERVICE_URL;
  else process.env.AI_SERVICE_URL = prevAiUrl;

  await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

test("GET /api/v1/internal/ai/generate-patch remains 404 while POST requires internal secret", async () => {
  const getRes = await fetch(`${baseUrl}/api/v1/internal/ai/generate-patch`);
  assert.equal(getRes.status, 404);

  const unauthPost = await fetch(`${baseUrl}/api/v1/internal/ai/generate-patch`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ runId: "r1" }),
  });
  assert.equal(unauthPost.status, 401);

  const authPostWithoutAi = await fetch(`${baseUrl}/api/v1/internal/ai/generate-patch`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-internal-secret": "test-internal-secret",
    },
    body: JSON.stringify({ runId: "r1" }),
  });
  // Passed internal auth middleware and reached ai.service.js (503 when AI_SERVICE_URL is unset)
  assert.equal(authPostWithoutAi.status, 503);
});

test("GET /api/v1/runs requires JWT authentication", async () => {
  const res = await fetch(`${baseUrl}/api/v1/runs`);
  assert.equal(res.status, 401);
});

test("Notification, AI key, and admin projects endpoints enforce JWT auth", async () => {
  const [notifRes, keyRes, adminProjRes] = await Promise.all([
    fetch(`${baseUrl}/api/v1/notifications`),
    fetch(`${baseUrl}/api/v1/auth/ai-key`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ apiKey: "AIzaSyExampleKey12345" }),
    }),
    fetch(`${baseUrl}/api/v1/admin/projects`),
  ]);

  assert.equal(notifRes.status, 401);
  assert.equal(keyRes.status, 401);
  assert.equal(adminProjRes.status, 401);
});
