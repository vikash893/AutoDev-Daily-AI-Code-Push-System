import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import app from "../src/app.js";

let server;
let baseUrl;

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("health endpoint remains available", async () => {
  const response = await fetch(`${baseUrl}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok", service: "api" });
});

test("project APIs require authentication and internal AI paths are not public", async () => {
  const protectedResponse = await fetch(`${baseUrl}/api/v1/projects`);
  assert.equal(protectedResponse.status, 401);
  const internalResponse = await fetch(`${baseUrl}/api/v1/internal/ai/generate-patch`);
  assert.equal(internalResponse.status, 404);
});
