import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import mongoose from "mongoose";
import app from "../src/app.js";
import { connectDatabase, disconnectDatabase } from "../src/config/db.js";
import { validateBacklogAndCycles } from "../src/services/backlog.service.js";
import {
  Repository,
  Task,
  TaskExecution,
  TaskRepository,
  User,
} from "../src/models/index.js";

test("validateBacklogAndCycles detects circular dependencies with cycle path", () => {
  const cyclic = {
    project: "demo",
    conventions: "ESM",
    tasks: [
      {
        id: "T-001",
        title: "First task",
        description: "Depends on T-002 to create a cycle",
        priority: 1,
        dependsOn: ["T-002"],
        status: "TODO",
      },
      {
        id: "T-002",
        title: "Second task",
        description: "Depends on T-001 to complete the cycle",
        priority: 2,
        dependsOn: ["T-001"],
        status: "TODO",
      },
    ],
  };

  assert.throws(() => validateBacklogAndCycles(cyclic), /Dependency cycle detected/i);
});

test("validateBacklogAndCycles accepts a valid DAG backlog", () => {
  const valid = validateBacklogAndCycles({
    project: "demo",
    tasks: [
      {
        id: "T-001",
        title: "Create schema",
        description: "Create Mongoose schema for items",
        priority: 1,
        dependsOn: [],
        status: "DONE",
      },
      {
        id: "T-002",
        title: "Add routes",
        description: "Create Express routes using schema",
        priority: 2,
        dependsOn: ["T-001"],
        status: "TODO",
      },
    ],
  });
  assert.equal(valid.tasks.length, 2);
});

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017/autodev_test_platform";

let mongoAvailable = false;
try {
  await connectDatabase(TEST_DB_URI);
  mongoAvailable = mongoose.connection.readyState === 1;
} catch {
  mongoAvailable = false;
}

test(
  "Admin RBAC + Kill Switch + Analytics + GitHub Webhook HMAC + SSE Stream",
  { skip: !mongoAvailable },
  async () => {
    const server = app.listen(0);
    const prevWebhookSecret = process.env.GITHUB_WEBHOOK_SECRET;
    process.env.GITHUB_WEBHOOK_SECRET = "test-webhook-secret-123";

    try {
      await mongoose.connection.db.dropDatabase();
      const port = server.address().port;
      const baseUrl = `http://127.0.0.1:${port}`;

      // Register developer and promote an admin user
      const devReg = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Dev User",
          email: "dev@example.com",
          password: "Password123!",
        }),
      }).then((r) => r.json());

      const adminReg = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Admin User",
          email: "admin@example.com",
          password: "Password123!",
        }),
      }).then((r) => r.json());

      await User.updateOne(
        { email: "admin@example.com" },
        { $set: { role: "admin" } },
      );

      // Non-admin blocked from /admin/overview
      const nonAdminRes = await fetch(`${baseUrl}/api/v1/admin/overview`, {
        headers: { Authorization: `Bearer ${devReg.token}` },
      });
      assert.equal(nonAdminRes.status, 403);

      // Admin can access overview and toggle global kill switch
      const adminOverview = await fetch(`${baseUrl}/api/v1/admin/overview`, {
        headers: { Authorization: `Bearer ${adminReg.token}` },
      });
      assert.equal(adminOverview.status, 200);

      const ksRes = await fetch(`${baseUrl}/api/v1/admin/kill-switch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminReg.token}`,
        },
        body: JSON.stringify({ paused: true, reason: "Test pause" }),
      });
      assert.equal(ksRes.status, 200);
      const ksBody = await ksRes.json();
      assert.equal(ksBody.config.globalPaused, true);

      // Reset kill switch
      await fetch(`${baseUrl}/api/v1/admin/kill-switch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminReg.token}`,
        },
        body: JSON.stringify({ paused: false }),
      });

      // Seed repo, task, execution for analytics, webhook, and SSE
      const repo = await Repository.create({
        userId: devReg.user.id,
        githubRepoId: "999999",
        name: "demo-api",
        fullName: "dev/demo-api",
        owner: "dev",
        htmlUrl: "https://github.com/dev/demo-api",
      });
      const task = await Task.create({
        userId: devReg.user.id,
        title: "Test task",
        prompt: "Implement demo endpoint with tests",
        status: "awaiting_approval",
      });
      const tr = await TaskRepository.create({
        taskId: task._id,
        userId: devReg.user.id,
        repositoryId: repo._id,
        repoFullName: repo.fullName,
        status: "awaiting_approval",
        pullRequestNumber: 42,
      });
      const exec = await TaskExecution.create({
        taskId: task._id,
        taskRepositoryId: tr._id,
        repositoryId: repo._id,
        userId: devReg.user.id,
        status: "awaiting_approval",
        currentStep: "FINAL_REVIEW",
        tokenUsage: { promptTokens: 1000, completionTokens: 500, totalTokens: 1500 },
        costPaise: 5,
        logs: [{ step: "FINAL_REVIEW", level: "success", message: "Ready" }],
      });
      tr.latestExecutionId = exec._id;
      await tr.save();

      // Analytics endpoint returns real aggregated metrics
      const analyticsRes = await fetch(`${baseUrl}/api/v1/dashboard/analytics`, {
        headers: { Authorization: `Bearer ${devReg.token}` },
      });
      assert.equal(analyticsRes.status, 200);
      const analytics = await analyticsRes.json();
      assert.equal(analytics.summary.totalRuns, 1);
      assert.equal(analytics.summary.totalTokens, 1500);

      // SSE stream emits status, logs, done for terminal/approval execution
      const sseRes = await fetch(
        `${baseUrl}/api/v1/tasks/executions/${exec._id}/stream?token=${encodeURIComponent(devReg.token)}`,
      );
      assert.equal(sseRes.status, 200);
      const sseText = await sseRes.text();
      assert.ok(sseText.includes("event: status"));
      assert.ok(sseText.includes("event: logs"));
      assert.ok(sseText.includes("event: done"));

      // GitHub webhook rejects bad signature and accepts valid HMAC signature
      const payload = JSON.stringify({
        action: "closed",
        pull_request: { number: 42, merged: true, merged_by: { login: "dev" } },
        repository: { full_name: "dev/demo-api" },
      });

      const badWebhook = await fetch(`${baseUrl}/api/v1/webhooks/github`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-GitHub-Event": "pull_request",
          "X-Hub-Signature-256": "sha256=deadbeef",
        },
        body: payload,
      });
      assert.equal(badWebhook.status, 401);

      const sig = `sha256=${createHmac("sha256", "test-webhook-secret-123").update(payload).digest("hex")}`;
      const goodWebhook = await fetch(`${baseUrl}/api/v1/webhooks/github`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-GitHub-Event": "pull_request",
          "X-Hub-Signature-256": sig,
        },
        body: payload,
      });
      assert.equal(goodWebhook.status, 200);
      const updatedTask = await Task.findById(task._id).lean();
      assert.equal(updatedTask.status, "completed");
      assert.equal(updatedTask.workerStatus, "DONE");
    } finally {
      process.env.GITHUB_WEBHOOK_SECRET = prevWebhookSecret;
      server.close();
      await disconnectDatabase();
    }
  },
);
