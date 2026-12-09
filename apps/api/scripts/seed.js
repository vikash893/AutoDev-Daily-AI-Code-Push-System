import bcrypt from "bcryptjs";
import { computeUnifiedDiff } from "@autodev/shared";
import { connectDatabase, disconnectDatabase } from "../src/config/db.js";
import {
  ActivityLog,
  AgentRun,
  CodeReview,
  ConnectedAccount,
  GeneratedChange,
  getPlatformConfig,
  Notification,
  Repository,
  Task,
  TaskExecution,
  TaskRepository,
  TaskSchedule,
  TestResult,
  User,
} from "../src/models/index.js";

async function upsertUser({ name, email, password, role }) {
  const normalizedEmail = email.toLowerCase();
  let user = await User.findOne({ email: normalizedEmail });
  const passwordHash = await bcrypt.hash(password, 12);
  if (!user) {
    user = await User.create({
      name,
      email: normalizedEmail,
      passwordHash,
      role,
    });
    await ConnectedAccount.create({
      userId: user._id,
      provider: "local",
      providerAccountId: String(user._id),
      email: normalizedEmail,
      displayName: name,
    });
  } else {
    user.role = role;
    user.passwordHash = passwordHash;
    await user.save();
  }
  return user;
}

async function seed() {
  await connectDatabase();
  console.log("[Seed] Connected to MongoDB");

  await getPlatformConfig();

  const admin = await upsertUser({
    name: "AutoDev Admin",
    email: "admin@demo.com",
    password: "Admin@123!",
    role: "admin",
  });

  const owner1 = await upsertUser({
    name: "Divya Sharma",
    email: "dev@demo.com",
    password: "Developer@123!",
    role: "developer",
  });

  const owner2 = await upsertUser({
    name: "Maya Patel",
    email: "maya@demo.com",
    password: "Developer@123!",
    role: "developer",
  });

  // Clean previous demo data for demo owners so seed is idempotent
  const demoUserIds = [admin._id, owner1._id, owner2._id];
  const oldDemoTasks = await Task.find({
    userId: { $in: demoUserIds },
    title: /^\[Demo\]/,
  })
    .select("_id")
    .lean();
  const oldTaskIds = oldDemoTasks.map((t) => t._id);
  await Promise.all([
    Repository.deleteMany({ userId: { $in: demoUserIds }, githubRepoId: /^demo-/ }),
    Task.deleteMany({ _id: { $in: oldTaskIds } }),
    TaskRepository.deleteMany({ taskId: { $in: oldTaskIds } }),
    TaskExecution.deleteMany({ taskId: { $in: oldTaskIds } }),
    GeneratedChange.deleteMany({ taskId: { $in: oldTaskIds } }),
    CodeReview.deleteMany({ taskId: { $in: oldTaskIds } }),
    TestResult.deleteMany({ taskId: { $in: oldTaskIds } }),
    AgentRun.deleteMany({ taskId: { $in: oldTaskIds } }),
  ]);

  const repo1 = await Repository.create({
    userId: owner1._id,
    githubRepoId: "demo-repo-1",
    name: "commerce-api",
    fullName: "divya-dev/commerce-api",
    owner: "divya-dev",
    description: "Express + MongoDB e-commerce REST API with Zod validation and Node tests",
    language: "JavaScript",
    visibility: "public",
    private: false,
    defaultBranch: "main",
    selectedBranch: "main",
    htmlUrl: "https://github.com/divya-dev/commerce-api",
    isConnected: true,
    isSelected: true,
    active: true,
    tasksBacklog: {
      project: "commerce-api",
      conventions: "Express + Mongoose, ESM, Zod validation, node:test",
      tasks: [
        {
          id: "T-001",
          title: "Add Product Mongoose schema and validation",
          description: "Create Product model with title, slug, pricePaise, stock, and unit tests.",
          acceptance: ["src/models/Product.js exists", "Unit test validates negative price rejection"],
          priority: 1,
          dependsOn: [],
          filesHint: ["src/models/Product.js", "tests/product.test.js"],
          status: "DONE",
        },
        {
          id: "T-002",
          title: "Add GET /api/products pagination and filters",
          description: "List products filtered by category and search term with pagination metadata.",
          acceptance: ["GET /api/products returns 200 with items and total", "Integration tests pass"],
          priority: 2,
          dependsOn: ["T-001"],
          filesHint: ["src/routes/products.routes.js"],
          status: "IN_REVIEW",
        },
        {
          id: "T-003",
          title: "Implement shopping cart checkout endpoint",
          description: "Validate stock atomically and compute order totals in paise.",
          acceptance: ["POST /api/cart/checkout creates order", "Insufficient stock returns 409"],
          priority: 3,
          dependsOn: ["T-002"],
          filesHint: ["src/routes/cart.routes.js"],
          status: "TODO",
        },
      ],
    },
  });

  const repo2 = await Repository.create({
    userId: owner2._id,
    githubRepoId: "demo-repo-2",
    name: "analytics-web",
    fullName: "maya-codes/analytics-web",
    owner: "maya-codes",
    description: "React + Vite developer telemetry dashboard",
    language: "TypeScript",
    visibility: "private",
    private: true,
    defaultBranch: "main",
    selectedBranch: "main",
    htmlUrl: "https://github.com/maya-codes/analytics-web",
    isConnected: true,
    isSelected: true,
    active: true,
  });

  const demoSpecs = [
    { owner: owner1, repo: repo1, title: "[Demo] Add Product Mongoose schema", status: "completed", execStatus: "succeeded", prNumber: 14 },
    { owner: owner1, repo: repo1, title: "[Demo] Implement GET /products pagination", status: "awaiting_approval", execStatus: "awaiting_approval" },
    { owner: owner1, repo: repo1, title: "[Demo] Add JWT refresh rotation", status: "completed", execStatus: "succeeded", prNumber: 15 },
    { owner: owner1, repo: repo1, title: "[Demo] Add Stripe webhook signature guard", status: "needs_human", execStatus: "needs_human" },
    { owner: owner1, repo: repo1, title: "[Demo] Add inventory reservation lock", status: "failed", execStatus: "failed" },
    { owner: owner1, repo: repo1, title: "[Demo] Add daily order summary cron", status: "scheduled", execStatus: null },
    { owner: owner1, repo: repo1, title: "[Demo] Add rate limiter on /auth/login", status: "completed", execStatus: "succeeded", prNumber: 16 },
    { owner: owner1, repo: repo1, title: "[Demo] Add OpenAPI schema validation", status: "awaiting_approval", execStatus: "awaiting_approval" },
    { owner: owner2, repo: repo2, title: "[Demo] Build responsive sidebar navigation", status: "completed", execStatus: "succeeded", prNumber: 7 },
    { owner: owner2, repo: repo2, title: "[Demo] Add CSV export for run metrics", status: "completed", execStatus: "succeeded", prNumber: 8 },
    { owner: owner2, repo: repo2, title: "[Demo] Fix dark mode table contrast", status: "awaiting_approval", execStatus: "awaiting_approval" },
    { owner: owner2, repo: repo2, title: "[Demo] Add SSE live stream reconnect", status: "needs_human", execStatus: "needs_human" },
    { owner: owner2, repo: repo2, title: "[Demo] Add keyboard shortcut palette", status: "queued", execStatus: null },
    { owner: owner2, repo: repo2, title: "[Demo] Refactor chart tooltip formatting", status: "completed", execStatus: "succeeded", prNumber: 9 },
    { owner: owner1, repo: repo1, title: "[Demo] Add health check readiness probe", status: "completed", execStatus: "succeeded", prNumber: 17 },
  ];

  const sampleOld = 'export function health() {\n  return { ok: true };\n}\n';
  const sampleNew =
    'export function health(dbReady = true) {\n  return { ok: dbReady, service: "commerce-api" };\n}\n';
  const { diff, additions, deletions } = computeUnifiedDiff(
    "src/health.js",
    sampleOld,
    sampleNew,
  );

  let scheduleTargetTask = null;

  for (let i = 0; i < demoSpecs.length; i += 1) {
    const spec = demoSpecs[i];
    const task = await Task.create({
      userId: spec.owner._id,
      title: spec.title,
      prompt: `Implement ${spec.title.replace("[Demo] ", "")} following repository conventions with unit tests.`,
      status: spec.status,
      workerStatus:
        spec.status === "completed"
          ? "DONE"
          : spec.status === "needs_human"
            ? "NEEDS_HUMAN"
            : "TODO",
      priority: i % 3 === 0 ? "high" : "medium",
      repositoryCount: 1,
    });
    if (spec.status === "scheduled" && !scheduleTargetTask) {
      scheduleTargetTask = task;
    }

    const tr = await TaskRepository.create({
      taskId: task._id,
      userId: spec.owner._id,
      repositoryId: spec.repo._id,
      repoFullName: spec.repo.fullName,
      baseBranch: "main",
      targetBranch: `autodev/demo-task-${i + 1}`,
      workingBranch: `autodev/demo-task-${i + 1}`,
      status: spec.status,
      deliveryStatus: spec.prNumber
        ? "pr_created"
        : spec.status === "awaiting_approval"
          ? "ready_for_review"
          : "pending",
      pullRequestNumber: spec.prNumber || null,
      pullRequestUrl: spec.prNumber
        ? `${spec.repo.htmlUrl}/pull/${spec.prNumber}`
        : "",
    });

    if (spec.execStatus) {
      const createdAt = new Date(Date.now() - (i + 1) * 6 * 3600 * 1000);
      const exec = await TaskExecution.create({
        taskId: task._id,
        taskRepositoryId: tr._id,
        repositoryId: spec.repo._id,
        userId: spec.owner._id,
        trigger: i % 2 === 0 ? "manual" : "schedule",
        status: spec.execStatus,
        currentStep:
          spec.execStatus === "succeeded"
            ? "GITHUB_DELIVERY"
            : "FINAL_REVIEW",
        attemptCount: spec.execStatus === "needs_human" ? 3 : 1,
        baseBranch: "main",
        proposedBranch: `autodev/demo-task-${i + 1}`,
        durationMs: 3200 + i * 450,
        tokenUsage: {
          promptTokens: 2100 + i * 120,
          completionTokens: 640 + i * 45,
          totalTokens: 2740 + i * 165,
        },
        costPaise: Number((8.5 + i * 0.6).toFixed(2)),
        finalSummary: {
          commitMessage: `feat: ${spec.title.replace("[Demo] ", "").toLowerCase()}`,
          prTitle: spec.title.replace("[Demo] ", ""),
          explanation: "Implemented requested feature and verified syntax, secret scan, and lint checks.",
          highlights: ["Updated src/health.js", "Passed isolated sandbox verification"],
        },
        logs: [
          { step: "TASK_ANALYSIS", level: "info", message: `Started analysis for ${spec.title}`, timestamp: createdAt },
          { step: "REPO_ANALYSIS", level: "info", message: `Inspected ${spec.repo.fullName} repository tree`, timestamp: createdAt },
          { step: "CODE_GENERATION", level: "success", message: "Generated patch across 1 file(s)", timestamp: createdAt },
          {
            step: "TESTING",
            level: spec.execStatus === "failed" || spec.execStatus === "needs_human" ? "error" : "success",
            message:
              spec.execStatus === "failed" || spec.execStatus === "needs_human"
                ? "Verification check failed after retries; awaiting human review"
                : "All 4 isolated verification checks passed",
            timestamp: createdAt,
          },
        ],
        delivery: spec.prNumber
          ? {
              approved: true,
              approvedAt: createdAt,
              mode: "draft_pr",
              targetBranch: `autodev/demo-task-${i + 1}`,
              baseBranch: "main",
              commitSha: `abc1234deadbeef00000000000000000000000${i}`,
              commitUrl: `${spec.repo.htmlUrl}/commit/abc1234`,
              pullRequestNumber: spec.prNumber,
              pullRequestUrl: `${spec.repo.htmlUrl}/pull/${spec.prNumber}`,
              deliveredAt: createdAt,
            }
          : undefined,
        createdAt,
        completedAt: new Date(createdAt.getTime() + 4000),
      });

      tr.latestExecutionId = exec._id;
      await tr.save();

      await GeneratedChange.create({
        executionId: exec._id,
        taskId: task._id,
        repositoryId: spec.repo._id,
        userId: spec.owner._id,
        attempt: 1,
        isFinal: true,
        summary: "Updated health module with readiness check",
        operations: [{ action: "replace", path: "src/health.js", content: sampleNew }],
        files: [
          {
            path: "src/health.js",
            action: "modify",
            originalContent: sampleOld,
            newContent: sampleNew,
            diff,
            additions,
            deletions,
          },
        ],
        totalAdditions: additions,
        totalDeletions: deletions,
      });

      await CodeReview.create({
        executionId: exec._id,
        taskId: task._id,
        repositoryId: spec.repo._id,
        userId: spec.owner._id,
        attempt: 1,
        verdict: spec.execStatus === "needs_human" ? "changes_requested" : "approved",
        score: spec.execStatus === "needs_human" ? 64 : 95,
        summary:
          spec.execStatus === "needs_human"
            ? "Manual security verification requested for webhook handler."
            : "Clean implementation matching existing conventions.",
        issues: [],
      });

      await TestResult.create({
        executionId: exec._id,
        taskId: task._id,
        repositoryId: spec.repo._id,
        userId: spec.owner._id,
        attempt: 1,
        sandboxMode: "isolated_sandbox_runner",
        passed: !["failed", "needs_human"].includes(spec.execStatus),
        checks: [
          { name: "path-isolation", command: "sandbox:verify-paths", passed: true, exitCode: 0, durationMs: 12 },
          { name: "secret-scan", command: "sandbox:scan-secrets", passed: true, exitCode: 0, durationMs: 8 },
          { name: "syntax-and-compile", command: "node --check", passed: spec.execStatus !== "failed", exitCode: spec.execStatus === "failed" ? 1 : 0, durationMs: 45 },
          { name: "lint-and-quality", command: "sandbox:static-lint", passed: true, exitCode: 0, durationMs: 10 },
        ],
        summary:
          spec.execStatus === "failed"
            ? "1 of 4 verification check(s) failed."
            : "All 4 isolated verification checks passed.",
        totalDurationMs: 75,
      });

      await AgentRun.create({
        executionId: exec._id,
        taskId: task._id,
        repositoryId: spec.repo._id,
        userId: spec.owner._id,
        agentRole: "coder",
        attempt: 1,
        model: "gemini-2.5-flash",
        status: "succeeded",
        summary: "Generated structured file patch",
        tokenUsage: exec.tokenUsage,
        latencyMs: 1450,
      });
    }
  }

  if (scheduleTargetTask) {
    await TaskSchedule.deleteMany({ userId: owner1._id, name: "Daily 02:00 Commerce API Backlog Run" });
    await TaskSchedule.create({
      userId: owner1._id,
      taskId: scheduleTargetTask._id,
      name: "Daily 02:00 Commerce API Backlog Run",
      status: "active",
      scheduleType: "interval",
      intervalValue: 1,
      intervalUnit: "days",
      startDate: new Date(),
      nextRunAt: new Date(Date.now() + 6 * 3600 * 1000),
      runCount: 2,
    });
  }

  await Notification.create({
    userId: owner1._id,
    type: "review_ready",
    title: "Ready for review: [Demo] Implement GET /products pagination",
    message: "Verified changes passed AI code review and isolated sandbox checks.",
    link: "/tasks",
  });

  await ActivityLog.create({
    userId: owner1._id,
    action: "SEED_INITIALIZED",
    category: "repository",
    description: "Initialized demo workspace with repositories, tasks, and past executions",
  });

  console.log("[Seed] Seeded 1 admin (admin@demo.com / Admin@123!), 2 owners (dev@demo.com, maya@demo.com / Developer@123!), 2 repos, 15 tasks.");
  await disconnectDatabase();
}

seed().catch((err) => {
  console.error("[Seed Error]", err);
  process.exit(1);
});
