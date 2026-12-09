import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import mongoose from "mongoose";
import app from "../src/app.js";
import { connectDatabase, disconnectDatabase } from "../src/config/db.js";
import { Repository, Task, TaskSchedule } from "../src/models/index.js";
import { verifyUserGeminiKey } from "../src/services/aiClient.service.js";
import {
  acquireDistributedLock,
  cacheDelPrefix,
  cacheGetJson,
  cacheSetJson,
} from "../src/services/cache.service.js";
import { ServiceLoadBalancer } from "../src/services/loadBalancer.service.js";
import {
  buildPaginationMeta,
  parsePaginationParams,
} from "../src/utils/pagination.js";

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/autodev_scale_test";

let mongoAvailable = false;
try {
  await connectDatabase(TEST_DB_URI);
  mongoAvailable = mongoose.connection.readyState === 1;
} catch {
  mongoAvailable = false;
}

test("pagination helpers clamp boundaries and calculate metadata accurately", () => {
  const p1 = parsePaginationParams({ page: "-2", limit: "500" });
  assert.equal(p1.page, 1);
  assert.equal(p1.limit, 100);
  assert.equal(p1.skip, 0);

  const p2 = parsePaginationParams({ page: "3", limit: "15" });
  assert.equal(p2.page, 3);
  assert.equal(p2.limit, 15);
  assert.equal(p2.skip, 30);

  const meta = buildPaginationMeta({ page: 2, limit: 15, totalItems: 34 });
  assert.deepEqual(meta, {
    page: 2,
    limit: 15,
    totalItems: 34,
    totalPages: 3,
    hasNextPage: true,
    hasPrevPage: true,
  });
});

test("cache service and distributed lock prevent duplicate acquisition until released", async () => {
  await cacheSetJson("scale:user-1:items", { count: 42 }, 30);
  const hit = await cacheGetJson("scale:user-1:items");
  assert.deepEqual(hit, { count: 42 });

  await cacheDelPrefix("scale:user-1:");
  const afterInvalidate = await cacheGetJson("scale:user-1:items");
  assert.equal(afterInvalidate, null);

  const lock1 = await acquireDistributedLock("scheduler-test-lock", 5000);
  assert.ok(lock1);
  const lock2 = await acquireDistributedLock("scheduler-test-lock", 5000);
  assert.equal(lock2, null);

  await lock1.release();
  const lock3 = await acquireDistributedLock("scheduler-test-lock", 5000);
  assert.ok(lock3);
  await lock3.release();
});

test("ServiceLoadBalancer distributes round-robin and trips circuit breaker on failing nodes", () => {
  const lb = new ServiceLoadBalancer(
    ["http://ai-node-1:4001", "http://ai-node-2:4001"],
    { failureThreshold: 2, cooldownMs: 5000 },
  );

  const c1 = lb.getOrderedCandidates();
  const c2 = lb.getOrderedCandidates();
  assert.equal(c1[0].url, "http://ai-node-1:4001");
  assert.equal(c2[0].url, "http://ai-node-2:4001");

  // Fail node 1 twice -> circuit opens and node 2 is strictly prioritized
  const node1 = lb.nodes.find((n) => n.url === "http://ai-node-1:4001");
  lb.recordStart(node1);
  lb.recordFailure(node1, "ECONNREFUSED");
  lb.recordStart(node1);
  lb.recordFailure(node1, "ECONNREFUSED");

  const afterFail = lb.getOrderedCandidates();
  assert.equal(afterFail[0].url, "http://ai-node-2:4001");
  assert.equal(lb.getStats().find((s) => s.url === "http://ai-node-1:4001").healthy, false);
});

test("AI client load balancer automatically fails over across multiple live AI nodes", async () => {
  let node1Hits = 0;
  let node2Hits = 0;

  const failingServer = http.createServer((_req, res) => {
    node1Hits += 1;
    res.statusCode = 503;
    res.end(JSON.stringify({ message: "Node overloaded" }));
  });
  const healthyServer = http.createServer((_req, res) => {
    node2Hits += 1;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ valid: true, model: "gemini-auto", latencyMs: 5 }));
  });

  await Promise.all([
    new Promise((r) => failingServer.listen(0, r)),
    new Promise((r) => healthyServer.listen(0, r)),
  ]);

  const prevUrls = process.env.AI_SERVICE_URLS;
  process.env.AI_SERVICE_URLS = `http://127.0.0.1:${failingServer.address().port},http://127.0.0.1:${healthyServer.address().port}`;

  try {
    const res = await verifyUserGeminiKey({ apiKey: "AIzaSyTestPoolKey123456" });
    assert.equal(res.valid, true);
    assert.equal(node1Hits, 1);
    assert.equal(node2Hits, 1);
  } finally {
    process.env.AI_SERVICE_URLS = prevUrls || "";
    failingServer.close();
    healthyServer.close();
  }
});

test(
  "Paginated REST API endpoints (repositories, tasks, schedules) and health probe work end-to-end",
  { skip: !mongoAvailable },
  async () => {
    const apiServer = app.listen(0);
    try {
      await mongoose.connection.db.dropDatabase();
      const baseUrl = `http://127.0.0.1:${apiServer.address().port}`;

      // Health includes instanceId, redis status, and aiPool stats
      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      assert.ok(healthRes.headers.get("x-instance-id"));
      const health = await healthRes.json();
      assert.ok(Array.isArray(health.aiPool));
      assert.ok("redis" in health);

      const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Scale Tester",
          email: "scale@example.com",
          password: "ScalePassword123!",
        }),
      });
      const reg = await regRes.json();
      const headers = { Authorization: `Bearer ${reg.token}` };

      // Insert 5 repositories
      const repos = await Repository.insertMany(
        Array.from({ length: 5 }, (_, i) => ({
          userId: reg.user.id,
          githubRepoId: `repo-${i + 1}`,
          name: `service-${i + 1}`,
          fullName: `scale/service-${i + 1}`,
          owner: "scale",
          htmlUrl: `https://github.com/scale/service-${i + 1}`,
          isConnected: true,
        })),
      );

      // Fetch Page 2 with limit=2
      const repoPage2Res = await fetch(
        `${baseUrl}/api/v1/repositories?page=2&limit=2`,
        { headers },
      );
      const repoPage2 = await repoPage2Res.json();
      assert.equal(repoPage2.repositories.length, 2);
      assert.deepEqual(repoPage2.pagination, {
        page: 2,
        limit: 2,
        totalItems: 5,
        totalPages: 3,
        hasNextPage: true,
        hasPrevPage: true,
      });

      // Insert 4 tasks & verify pagination
      const tasks = await Task.insertMany(
        Array.from({ length: 4 }, (_, i) => ({
          userId: reg.user.id,
          title: `Paginated Task ${i + 1}`,
          prompt: `Implement feature number ${i + 1} cleanly`,
        })),
      );

      const taskPage2Res = await fetch(
        `${baseUrl}/api/v1/tasks?page=2&limit=2`,
        { headers },
      );
      const taskPage2 = await taskPage2Res.json();
      assert.equal(taskPage2.tasks.length, 2);
      assert.equal(taskPage2.pagination.totalItems, 4);
      assert.equal(taskPage2.pagination.totalPages, 2);
      assert.equal(taskPage2.pagination.hasNextPage, false);
      assert.equal(taskPage2.pagination.hasPrevPage, true);

      // Insert 3 schedules & verify pagination
      await TaskSchedule.insertMany(
        Array.from({ length: 3 }, (_, i) => ({
          userId: reg.user.id,
          taskId: tasks[i]._id,
          name: `Schedule ${i + 1}`,
          intervalValue: 30,
          intervalUnit: "minutes",
          startDate: new Date(),
          nextRunAt: new Date(Date.now() + 60000),
          repositoryId: repos[0]._id,
        })),
      );

      const schedPage1Res = await fetch(
        `${baseUrl}/api/v1/schedules?page=1&limit=2`,
        { headers },
      );
      const schedPage1 = await schedPage1Res.json();
      assert.equal(schedPage1.schedules.length, 2);
      assert.equal(schedPage1.pagination.totalItems, 3);
      assert.equal(schedPage1.pagination.totalPages, 2);
      assert.equal(schedPage1.pagination.hasNextPage, true);

      await mongoose.connection.db.dropDatabase();
    } finally {
      apiServer.close();
      await disconnectDatabase();
    }
  },
);