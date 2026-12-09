import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createAiApp } from "../../ai/src/server.js";
import app from "../src/app.js";
import { connectDatabase, disconnectDatabase } from "../src/config/db.js";
import { Repository, TaskExecution } from "../src/models/index.js";

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017/autodev_test_e2e";

let mongoAvailable = false;
try {
  await connectDatabase(TEST_DB_URI);
  mongoAvailable = mongoose.connection.readyState === 1;
} catch {
  mongoAvailable = false;
}

test(
  "E2E API + MongoDB + AI Service Integration Flow",
  { skip: !mongoAvailable },
  async () => {
    const aiApp = createAiApp();
    const aiServer = aiApp.listen(0);
    const apiServer = app.listen(0);

    try {
      await mongoose.connection.db.dropDatabase();

      const aiPort = aiServer.address().port;
      const apiPort = apiServer.address().port;
      process.env.AI_SERVICE_URL = `http://127.0.0.1:${aiPort}`;

      const apiUrl = `http://127.0.0.1:${apiPort}`;

      // 1. Health checks
      const healthRes = await fetch(`${apiUrl}/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = await healthRes.json();
      assert.equal(healthBody.database, "connected");

      // 2. Register User A and User B
      const regARes = await fetch(`${apiUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Alice Engineer",
          email: "alice@example.com",
          password: "StrongPassword123!",
        }),
      });
      assert.equal(regARes.status, 201);
      const regA = await regARes.json();
      assert.ok(regA.token);
      assert.equal(regA.user.email, "alice@example.com");

      const regBRes = await fetch(`${apiUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Bob Intruder",
          email: "bob@example.com",
          password: "StrongPassword123!",
        }),
      });
      assert.equal(regBRes.status, 201);
      const regB = await regBRes.json();

      const headersA = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${regA.token}`,
      };
      const headersB = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${regB.token}`,
      };

      // 3. Login + Password Recovery flow
      const loginRes = await fetch(`${apiUrl}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "alice@example.com",
          password: "StrongPassword123!",
        }),
      });
      assert.equal(loginRes.status, 200);

      const forgotRes = await fetch(`${apiUrl}/api/v1/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice@example.com" }),
      });
      assert.equal(forgotRes.status, 200);
      const forgotBody = await forgotRes.json();
      assert.ok(forgotBody.devToken);

      const resetRes = await fetch(`${apiUrl}/api/v1/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: forgotBody.devToken,
          password: "UpdatedPassword456!",
        }),
      });
      assert.equal(resetRes.status, 200);

      // 4. Settings: update encrypted Gemini key and verify key is masked, never leaked
      const gemRes = await fetch(`${apiUrl}/api/v1/settings/gemini`, {
        method: "PUT",
        headers: headersA,
        body: JSON.stringify({
          apiKey: "AIzaSyDummyTestKey1234567890",
        }),
      });
      assert.equal(gemRes.status, 200);
      const gemBody = await gemRes.json();
      assert.equal(gemBody.user.gemini.hasPersonalKey, true);
      assert.equal(gemBody.user.gemini.keyHint, "AIza••••7890");
      assert.ok(!JSON.stringify(gemBody).includes("AIzaSyDummyTestKey1234567890"));

      // 5. Create two repositories for Alice and test multi-repo filtering + selection + isolation
      const [repo1, repo2] = await Repository.create([
        {
          userId: regA.user.id,
          githubRepoId: "1001",
          name: "ecommerce-web",
          fullName: "alice/ecommerce-web",
          owner: "alice",
          description: "React storefront",
          language: "JavaScript",
          visibility: "private",
          private: true,
          defaultBranch: "main",
          selectedBranch: "main",
          htmlUrl: "https://github.com/alice/ecommerce-web",
          isConnected: true,
        },
        {
          userId: regA.user.id,
          githubRepoId: "1002",
          name: "ecommerce-api",
          fullName: "alice/ecommerce-api",
          owner: "alice",
          description: "Express REST backend",
          language: "TypeScript",
          visibility: "public",
          private: false,
          defaultBranch: "main",
          selectedBranch: "develop",
          htmlUrl: "https://github.com/alice/ecommerce-api",
          isConnected: true,
        },
      ]);

      const reposListRes = await fetch(
        `${apiUrl}/api/v1/repositories?q=ecommerce`,
        { headers: headersA },
      );
      assert.equal(reposListRes.status, 200);
      const reposList = await reposListRes.json();
      assert.equal(reposList.repositories.length, 2);

      // User B cannot see or mutate Alice's repositories
      const reposListBRes = await fetch(`${apiUrl}/api/v1/repositories`, {
        headers: headersB,
      });
      const reposListB = await reposListBRes.json();
      assert.equal(reposListB.repositories.length, 0);

      const bobMutateRes = await fetch(
        `${apiUrl}/api/v1/repositories/${repo1._id}`,
        {
          method: "PATCH",
          headers: headersB,
          body: JSON.stringify({ isSelected: true }),
        },
      );
      assert.equal(bobMutateRes.status, 404);

      // 6. Create Multi-Repository Scheduled Task (with roadmap stages)
      const createTaskRes = await fetch(`${apiUrl}/api/v1/tasks`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({
          title: "Build E-commerce Auth & Cart",
          prompt:
            "Implement authentication and shopping cart endpoints across frontend and backend.",
          repositoryIds: [String(repo1._id), String(repo2._id)],
          executionMode: "autonomous",
          priority: "high",
          runImmediately: false,
          schedule: {
            enabled: true,
            name: "E-commerce 3-Day Roadmap",
            scheduleType: "roadmap",
            intervalValue: 1,
            intervalUnit: "days",
            stages: [
              {
                title: "Day 1: Auth System",
                prompt: "Create authentication pages and endpoints",
              },
              {
                title: "Day 2: Product Listing",
                prompt: "Implement product listing UI and APIs",
              },
              {
                title: "Day 3: Shopping Cart",
                prompt: "Implement shopping cart and checkout tests",
              },
            ],
          },
        }),
      });
      assert.equal(createTaskRes.status, 201);
      const createdTask = await createTaskRes.json();
      assert.ok(createdTask.task.id);
      assert.ok(createdTask.schedule.id);

      // 7. Verify Task Details isolation & Schedule lifecycle (pause / resume / trigger / cancel)
      const taskDetailsRes = await fetch(
        `${apiUrl}/api/v1/tasks/${createdTask.task.id}`,
        { headers: headersA },
      );
      assert.equal(taskDetailsRes.status, 200);
      const taskDetails = await taskDetailsRes.json();
      assert.equal(taskDetails.taskRepositories.length, 2);

      const bobTaskRes = await fetch(
        `${apiUrl}/api/v1/tasks/${createdTask.task.id}`,
        { headers: headersB },
      );
      assert.equal(bobTaskRes.status, 404);

      const pauseRes = await fetch(
        `${apiUrl}/api/v1/schedules/${createdTask.schedule.id}/pause`,
        { method: "POST", headers: headersA },
      );
      assert.equal(pauseRes.status, 200);
      assert.equal((await pauseRes.json()).schedule.status, "paused");

      const resumeRes = await fetch(
        `${apiUrl}/api/v1/schedules/${createdTask.schedule.id}/resume`,
        { method: "POST", headers: headersA },
      );
      assert.equal(resumeRes.status, 200);
      assert.equal((await resumeRes.json()).schedule.status, "active");

      const triggerRes = await fetch(
        `${apiUrl}/api/v1/schedules/${createdTask.schedule.id}/trigger`,
        { method: "POST", headers: headersA },
      );
      assert.equal(triggerRes.status, 200);
      const triggerBody = await triggerRes.json();
      assert.equal(triggerBody.executions.length, 2);
      assert.equal(
        triggerBody.executions[0].scheduleStageTitle,
        "Day/Stage 1: Day 1: Auth System",
      );

      // Clean up any queued execution background timers before exit
      await TaskExecution.updateMany(
        { taskId: createdTask.task.id },
        { $set: { status: "cancelled" } },
      );

      const cancelSchedRes = await fetch(
        `${apiUrl}/api/v1/schedules/${createdTask.schedule.id}/cancel`,
        { method: "POST", headers: headersA },
      );
      assert.equal(cancelSchedRes.status, 200);

      // 8. Dashboard overview reflects persisted state
      const overviewRes = await fetch(`${apiUrl}/api/v1/dashboard/overview`, {
        headers: headersA,
      });
      assert.equal(overviewRes.status, 200);
      const overview = await overviewRes.json();
      assert.equal(overview.stats.connectedRepositories, 2);
      assert.ok(overview.recentActivity.length >= 3);

      await mongoose.connection.db.dropDatabase();
    } finally {
      aiServer.close();
      apiServer.close();
      await disconnectDatabase();
    }
  },
);