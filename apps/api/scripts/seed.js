import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { AdminConfig } from "../src/models/AdminConfig.js";
import { Notification } from "../src/models/Notification.js";
import { Project } from "../src/models/Project.js";
import { Run } from "../src/models/Run.js";
import { RunLog } from "../src/models/RunLog.js";
import { Task } from "../src/models/Task.js";
import { User } from "../src/models/User.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

async function upsertUser({ name, email, password, role }) {
  const normalizedEmail = email.toLowerCase();
  const passwordHash = await bcrypt.hash(password, 12);
  let user = await User.findOne({ email: normalizedEmail });
  if (!user) {
    user = await User.create({ name, email: normalizedEmail, passwordHash, role });
  } else {
    user.name = name;
    user.role = role;
    user.passwordHash = passwordHash;
    await user.save();
  }
  return user;
}

async function seed() {
  const mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/autodev";
  await mongoose.connect(mongoUri);

  await AdminConfig.findOneAndUpdate(
    { key: "global" },
    {
      $setOnInsert: {
        key: "global",
        maxActiveRuns: 25,
        maxProjectsPerUser: 25,
        maxTasksPerProject: 1000,
        killSwitch: false,
      },
    },
    { upsert: true, new: true },
  );

  const [admin, owner1, owner2, reviewer] = await Promise.all([
    upsertUser({
      name: "AutoDev Admin",
      email: "admin@autodev.local",
      password: "AutoDevAdmin123!",
      role: "admin",
    }),
    upsertUser({
      name: "Aarav Mehta (Owner 1)",
      email: "owner1@autodev.local",
      password: "AutoDevOwner123!",
      role: "user",
    }),
    upsertUser({
      name: "Diya Sharma (Owner 2)",
      email: "owner2@autodev.local",
      password: "AutoDevOwner123!",
      role: "user",
    }),
    upsertUser({
      name: "Kabir Verma (Reviewer)",
      email: "reviewer@autodev.local",
      password: "AutoDevReviewer123!",
      role: "user",
    }),
  ]);

  const demoNames = ["Demo SaaS Starter", "Demo Analytics Microservice"];
  const existingDemos = await Project.find({ projectName: { $in: demoNames } }).select("_id").lean();
  const existingIds = existingDemos.map((p) => p._id);
  if (existingIds.length) {
    const oldRuns = await Run.find({ projectId: { $in: existingIds } }).select("_id").lean();
    const oldRunIds = oldRuns.map((r) => r._id);
    await Promise.all([
      Task.deleteMany({ projectId: { $in: existingIds } }),
      RunLog.deleteMany({ runId: { $in: oldRunIds } }),
      Notification.deleteMany({ projectId: { $in: existingIds } }),
      Run.deleteMany({ projectId: { $in: existingIds } }),
      Project.deleteMany({ _id: { $in: existingIds } }),
    ]);
  }

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  const project1 = await Project.create({
    projectName: "Demo SaaS Starter",
    repoOwner: "autodev-demo",
    repoName: "saas-starter",
    baseBranch: "main",
    conventions: "ES Modules, Prettier, Vitest unit tests under tests/",
    tasksPath: "tasks.json",
    cron: "0 9 * * *",
    scheduleTime: "09:00",
    timezone: "Asia/Kolkata",
    installCommand: "npm ci",
    lintCommand: "npm run lint",
    testCommand: "npm test",
    buildCommand: "npm run build",
    autonomy: "PR_ONLY",
    model: "gemini-2.0-flash",
    dailyBudgetPaise: 5000,
    nextRunAt: new Date(now + dayMs),
    isActive: true,
    ownerId: owner1._id,
    reviewers: [reviewer._id],
  });

  const project2 = await Project.create({
    projectName: "Demo Analytics Microservice",
    repoOwner: "autodev-demo",
    repoName: "analytics-service",
    baseBranch: "main",
    conventions: "Express + Zod validators + Node test runner",
    tasksPath: "tasks.json",
    cron: "30 10 * * *",
    scheduleTime: "10:30",
    timezone: "Asia/Kolkata",
    installCommand: "npm ci",
    lintCommand: "npm run lint",
    testCommand: "npm test",
    autonomy: "DRY_RUN",
    model: "gemini-2.0-flash",
    dailyBudgetPaise: 3000,
    nextRunAt: new Date(now + 2 * dayMs),
    isActive: true,
    ownerId: owner2._id,
    reviewers: [],
  });

  const project1Tasks = [
    {
      taskId: "T-001",
      title: "Initialize Express health endpoint and config",
      description: "Add /health endpoint returning uptime and build hash.",
      acceptance: ["GET /health returns 200 JSON"],
      priority: "urgent",
      status: "done",
      dayNumber: 1,
      scheduledAt: new Date(now - 3 * dayMs),
      prNumber: 11,
      prUrl: "https://github.com/autodev-demo/saas-starter/pull/11",
      branch: "autodev/T-001-health-endpoint",
      attempts: 1,
    },
    {
      taskId: "T-002",
      title: "Add JWT auth middleware with expiry check",
      description: "Validate Bearer token signature and reject expired tokens.",
      acceptance: ["401 on invalid token", "Unit tests verify expiry"],
      priority: "high",
      dependsOn: ["T-001"],
      status: "done",
      dayNumber: 2,
      scheduledAt: new Date(now - 2 * dayMs),
      prNumber: 12,
      prUrl: "https://github.com/autodev-demo/saas-starter/pull/12",
      branch: "autodev/T-002-jwt-middleware",
      attempts: 1,
    },
    {
      taskId: "T-003",
      title: "Implement pagination on invoices list endpoint",
      description: "Support ?page and ?limit with Zod bounds validation.",
      acceptance: ["Returns items, total, page, totalPages"],
      priority: "high",
      dependsOn: ["T-002"],
      status: "in_review",
      dayNumber: 3,
      scheduledAt: new Date(now - dayMs),
      prNumber: 15,
      prUrl: "https://github.com/autodev-demo/saas-starter/pull/15",
      branch: "autodev/T-003-invoice-pagination",
      attempts: 1,
    },
    {
      taskId: "T-004",
      title: "Add Stripe webhook signature verifier",
      description: "Verify webhook HMAC header before updating subscription status.",
      acceptance: ["Rejects tampered signatures with 401"],
      priority: "high",
      dependsOn: ["T-002"],
      status: "needs_human",
      dayNumber: 4,
      scheduledAt: new Date(now - 6 * 3600 * 1000),
      branch: "autodev/T-004-stripe-webhook",
      attempts: 3,
      notes: "Retry exhausted due to missing STRIPE_WEBHOOK_SECRET fixture in unit tests.",
    },
    {
      taskId: "T-005",
      title: "Create CSV export service for monthly usage",
      description: "Stream CSV rows safely without loading entire collection into memory.",
      acceptance: ["CSV header matches spec", "Handles special characters"],
      priority: "normal",
      dependsOn: ["T-003"],
      status: "todo",
      dayNumber: 5,
      scheduledAt: new Date(now + dayMs),
    },
    {
      taskId: "T-006",
      title: "Add role-based audit logging decorator",
      description: "Emit immutable audit log entries on admin mutations.",
      acceptance: ["Records actorId, action, targetId"],
      priority: "normal",
      dependsOn: ["T-005"],
      status: "todo",
      dayNumber: 6,
      scheduledAt: new Date(now + 2 * dayMs),
    },
    {
      taskId: "T-007",
      title: "Add Redis rate limiter per API key",
      description: "Enforce sliding window request quota per workspace.",
      acceptance: ["Returns X-RateLimit-Remaining header"],
      priority: "low",
      status: "todo",
      dayNumber: 7,
      scheduledAt: new Date(now + 3 * dayMs),
    },
    {
      taskId: "T-008",
      title: "Implement email digest template renderer",
      description: "Render weekly summary HTML email with inline CSS.",
      acceptance: ["Escapes user input"],
      priority: "low",
      status: "backlog",
      dayNumber: 8,
      scheduledAt: new Date(now + 4 * dayMs),
    },
  ];

  const project2Tasks = [
    {
      taskId: "T-101",
      title: "Set up event ingestion schema with Zod",
      description: "Validate eventName, userId, timestamp, and properties.",
      acceptance: ["Rejects malformed timestamps"],
      priority: "urgent",
      status: "done",
      dayNumber: 1,
      scheduledAt: new Date(now - 2 * dayMs),
      prNumber: 4,
      prUrl: "https://github.com/autodev-demo/analytics-service/pull/4",
      attempts: 1,
    },
    {
      taskId: "T-102",
      title: "Aggregate daily active users rollup job",
      description: "Compute daily unique active counts from event stream.",
      acceptance: ["Idempotent rollup per UTC day"],
      priority: "high",
      dependsOn: ["T-101"],
      status: "in_review",
      dayNumber: 2,
      scheduledAt: new Date(now - dayMs),
      prNumber: 7,
      prUrl: "https://github.com/autodev-demo/analytics-service/pull/7",
      attempts: 1,
    },
    {
      taskId: "T-103",
      title: "Expose /metrics Prometheus endpoint",
      description: "Publish ingestion latency histogram and queue backlog gauge.",
      acceptance: ["Returns text/plain Prometheus exposition format"],
      priority: "high",
      dependsOn: ["T-101"],
      status: "todo",
      dayNumber: 3,
      scheduledAt: new Date(now + dayMs),
    },
    {
      taskId: "T-104",
      title: "Add retention funnel query endpoint",
      description: "Compute D1, D7, D30 cohort retention percentages.",
      acceptance: ["Covers cohorts with zero signups"],
      priority: "normal",
      dependsOn: ["T-102"],
      status: "blocked",
      dayNumber: 4,
      scheduledAt: new Date(now + 2 * dayMs),
      notes: "Waiting on T-102 PR #7 merge.",
    },
    {
      taskId: "T-105",
      title: "Batch insert queue worker with backoff",
      description: "Flush batches of 200 events with exponential retry.",
      acceptance: ["Does not drop events on transient error"],
      priority: "normal",
      status: "todo",
      dayNumber: 5,
      scheduledAt: new Date(now + 3 * dayMs),
    },
    {
      taskId: "T-106",
      title: "Anonymize IP addresses before storage",
      description: "Hash IPv4/IPv6 using rotating daily salt.",
      acceptance: ["No raw IPs persisted"],
      priority: "high",
      status: "todo",
      dayNumber: 6,
      scheduledAt: new Date(now + 4 * dayMs),
    },
    {
      taskId: "T-107",
      title: "Add OpenAPI spec generator script",
      description: "Generate openapi.json from Zod route schemas.",
      acceptance: ["Produces valid OpenAPI 3.1 document"],
      priority: "low",
      status: "todo",
      dayNumber: 7,
      scheduledAt: new Date(now + 5 * dayMs),
    },
  ];

  await Task.insertMany([
    ...project1Tasks.map((t) => ({ ...t, projectId: project1._id })),
    ...project2Tasks.map((t) => ({ ...t, projectId: project2._id })),
  ]);

  const sampleDiff = [
    "diff --git a/src/routes/invoices.js b/src/routes/invoices.js",
    "index 3a4b5c1..8f9d122 100644",
    "--- a/src/routes/invoices.js",
    "+++ b/src/routes/invoices.js",
    "@@ -10,6 +10,12 @@ export async function listInvoices(req, res) {",
    "-  const invoices = await Invoice.find({ orgId: req.user.orgId });",
    "-  res.json({ invoices });",
    "+  const page = Math.max(1, Number(req.query.page) || 1);",
    "+  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));",
    "+  const [invoices, total] = await Promise.all([",
    "+    Invoice.find({ orgId: req.user.orgId }).skip((page - 1) * limit).limit(limit),",
    "+    Invoice.countDocuments({ orgId: req.user.orgId }),",
    "+  ]);",
    "+  res.json({ invoices, page, limit, total, totalPages: Math.ceil(total / limit) });",
    " }",
  ].join("\n");

  const sampleSteps = [
    { name: "PICK_TASK", status: "DONE", durationMs: 120, detail: "Selected task" },
    { name: "CLONE_REPOSITORY", status: "DONE", durationMs: 1450, detail: "Cloned base branch main" },
    { name: "BUILD_CONTEXT", status: "DONE", durationMs: 380, detail: "Selected 6 files (3,420 tokens)" },
    { name: "GENERATE_CODE", status: "DONE", durationMs: 2800, detail: "Gemini patch generated" },
    { name: "VERIFY_CODE", status: "DONE", durationMs: 4100, detail: "Lint, test, and build passed" },
    { name: "CREATE_PULL_REQUEST", status: "DONE", durationMs: 920, detail: "Opened GitHub PR" },
  ];

  const runConfigs = [
    { projectId: project1._id, taskId: "T-001", status: "succeeded", costPaise: 42, duration: 11200, prNumber: 11, prUrl: "https://github.com/autodev-demo/saas-starter/pull/11", branchName: "autodev/T-001-health-endpoint" },
    { projectId: project1._id, taskId: "T-002", status: "succeeded", costPaise: 58, duration: 14800, prNumber: 12, prUrl: "https://github.com/autodev-demo/saas-starter/pull/12", branchName: "autodev/T-002-jwt-middleware" },
    { projectId: project1._id, taskId: "T-003", status: "succeeded", costPaise: 64, duration: 16400, prNumber: 15, prUrl: "https://github.com/autodev-demo/saas-starter/pull/15", branchName: "autodev/T-003-invoice-pagination", diff: sampleDiff, diffStats: { filesChanged: 2, additions: 7, deletions: 2 } },
    { projectId: project1._id, taskId: "T-004", status: "needs_human", costPaise: 145, duration: 29500, retriesUsed: 2, attempts: 3, errorMessage: "Tests failed after 2 retries: STRIPE_WEBHOOK_SECRET missing in test fixture" },
    { projectId: project1._id, taskId: "T-004", status: "failed", costPaise: 51, duration: 9200, errorMessage: "Lint check exited with code 1 on stripe.webhook.js" },
    { projectId: project1._id, taskId: "T-005", status: "queued", costPaise: 0, duration: 0 },
    { projectId: project2._id, taskId: "T-101", status: "succeeded", costPaise: 39, duration: 10300, prNumber: 4, prUrl: "https://github.com/autodev-demo/analytics-service/pull/4", branchName: "autodev/T-101-zod-events" },
    { projectId: project2._id, taskId: "T-102", status: "succeeded", costPaise: 73, duration: 18900, prNumber: 7, prUrl: "https://github.com/autodev-demo/analytics-service/pull/7", branchName: "autodev/T-102-dau-rollup", diff: sampleDiff, diffStats: { filesChanged: 1, additions: 7, deletions: 2 } },
    { projectId: project2._id, taskId: "T-103", status: "failed", costPaise: 44, duration: 8400, errorMessage: "Build error: prom-client import unresolved" },
    { projectId: project2._id, taskId: "T-105", status: "cancelled", costPaise: 12, duration: 3100, errorMessage: "Cancelled by user during verification" },
  ];

  const createdRuns = [];
  for (let i = 0; i < runConfigs.length; i += 1) {
    const cfg = runConfigs[i];
    const startedAt = new Date(now - (runConfigs.length - i) * 3600 * 1000);
    const completedAt = cfg.status === "queued" ? null : new Date(startedAt.getTime() + cfg.duration);
    const run = await Run.create({
      ...cfg,
      trigger: i % 2 === 0 ? "schedule" : "manual",
      startedAt: cfg.status === "queued" ? null : startedAt,
      completedAt,
      steps: cfg.status === "queued" ? [] : sampleSteps,
      tokens: cfg.costPaise > 0 ? { inputTokens: 2100, outputTokens: 640 } : { inputTokens: 0, outputTokens: 0 },
      contextFiles: ["package.json", "src/app.js", "src/routes/invoices.js", "tests/invoices.test.js"],
      warnings: cfg.status === "needs_human" ? ["2 retries exhausted on verification failure"] : [],
      checkOutputs: cfg.status === "queued"
        ? []
        : [
            { name: "install", status: "PASSED", exitCode: 0, durationMs: 1200, output: "up to date" },
            { name: "lint", status: cfg.status === "failed" ? "FAILED" : "PASSED", exitCode: cfg.status === "failed" ? 1 : 0, durationMs: 650, output: cfg.status === "failed" ? "1 error in lint" : "0 warnings" },
            { name: "test", status: cfg.status === "needs_human" ? "FAILED" : "PASSED", exitCode: cfg.status === "needs_human" ? 1 : 0, durationMs: 2200, output: cfg.status === "needs_human" ? "AssertionError: webhook secret unset" : "All 12 tests passed" },
          ],
    });
    createdRuns.push(run);
    await RunLog.insertMany([
      { runId: run._id, step: "PICK_TASK", status: "COMPLETED", message: `Picked task ${cfg.taskId}` },
      { runId: run._id, step: "GENERATE_CODE", status: "COMPLETED", message: "Generated patch from repository context" },
      {
        runId: run._id,
        step: "VERIFY_CODE",
        level: cfg.status === "failed" || cfg.status === "needs_human" ? "error" : "info",
        status: cfg.status.toUpperCase(),
        message: cfg.errorMessage || "Verification suite succeeded cleanly",
      },
    ]);
  }

  await Notification.insertMany([
    {
      userId: owner1._id,
      projectId: project1._id,
      runId: createdRuns[2]._id,
      type: "pr_opened",
      title: "PR #15 opened for T-003",
      message: "Demo SaaS Starter: Invoice pagination PR is ready for review.",
      prUrl: "https://github.com/autodev-demo/saas-starter/pull/15",
      read: false,
    },
    {
      userId: owner1._id,
      projectId: project1._id,
      runId: createdRuns[3]._id,
      type: "needs_human",
      title: "Needs human review: T-004",
      message: "Demo SaaS Starter: Retry limit reached on Stripe webhook verifier.",
      read: false,
    },
    {
      userId: owner1._id,
      projectId: project1._id,
      runId: createdRuns[1]._id,
      type: "pr_merged",
      title: "PR #12 merged",
      message: "Demo SaaS Starter: T-002 automatically marked done.",
      prUrl: "https://github.com/autodev-demo/saas-starter/pull/12",
      read: true,
    },
  ]);

  console.log("Seed complete:");
  console.log("  Admin:    admin@autodev.local / AutoDevAdmin123!");
  console.log("  Owner 1:  owner1@autodev.local / AutoDevOwner123!");
  console.log("  Owner 2:  owner2@autodev.local / AutoDevOwner123!");
  console.log("  Reviewer: reviewer@autodev.local / AutoDevReviewer123!");
  console.log(`  Projects: ${project1.projectName}, ${project2.projectName} (${admin.email})`);

  await mongoose.disconnect();
}

seed().catch(async (error) => {
  console.error("Seed failed:", error);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
