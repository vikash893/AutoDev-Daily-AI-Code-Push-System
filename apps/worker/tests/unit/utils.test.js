import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { ErrorCodes, LogSteps, RunStatuses, TaskStatuses } from "../../src/errors.js";
import { buildBranchName, buildCommitMessage } from "../../src/pipeline/git.js";
import { executeWithRetry } from "../../src/pipeline/retry.js";
import { matchesCronInTimezone, WorkerScheduler } from "../../src/scheduler.js";
import { resolveVerificationPlan } from "../../src/pipeline/checks.js";
import { CostCalculator } from "../../src/utils/costCalculator.js";
import { WorkerLogger } from "../../src/utils/logger.js";

describe("Worker Utils, Cost, Retry, and Scheduler", () => {
  describe("CostCalculator", () => {
    it("computes costPaise = (inputTokens * inputRate) + (outputTokens * outputRate) and handles missing metadata", () => {
      const calc = new CostCalculator({ inputRate: 0.02, outputRate: 0.06 });

      const a0 = calc.recordAttempt(0, { inputTokens: 1000, outputTokens: 500 });
      expect(a0.costPaise).toBe(50);

      const a1 = calc.recordAttempt(1, null);
      expect(a1.metadataAvailable).toBe(false);
      expect(a1.inputTokens).toBeNull();
      expect(a1.costPaise).toBeNull();

      const summary = calc.getSummary();
      expect(summary.inputTokens).toBe(1000);
      expect(summary.outputTokens).toBe(500);
      expect(summary.totalCostPaise).toBe(50);

      const emptyCalc = new CostCalculator({ inputRate: 0.05, outputRate: 0.1 });
      emptyCalc.recordAttempt(0, undefined);
      expect(emptyCalc.getSummary().metadataAvailable).toBe(false);
      expect(emptyCalc.getSummary().totalCostPaise).toBeNull();
    });
  });

  describe("WorkerLogger", () => {
    it("emits structured redacted events and forwards them to backendClient", async () => {
      const written = [];
      const sendRunLog = vi.fn().mockResolvedValue({ ok: true });
      const logger = new WorkerLogger({
        secrets: ["secret-token-xyz"],
        backendClient: { sendRunLog },
        writeFn: (line) => written.push(JSON.parse(line)),
      });

      const evt = await logger.emitEvent({
        runId: "run-1",
        step: LogSteps.VERIFY_CODE,
        status: "RUNNING",
        message: "Running with token secret-token-xyz",
        metadata: { apiKey: "sk-proj-1234567890abcdefghijklmnop" },
      });

      expect(evt.step).toBe("VERIFY_CODE");
      expect(evt.message).not.toContain("secret-token-xyz");
      expect(evt.metadata.apiKey).toBe("[REDACTED]");
      expect(sendRunLog).toHaveBeenCalledWith("run-1", evt);
      expect(written).toHaveLength(1);
    });
  });

  describe("Retry Engine", () => {
    it("enforces at most 2 retries after initial attempt and marks NEEDS_HUMAN when exhausted", async () => {
      const updateRunStatus = vi.fn().mockResolvedValue({});
      const updateTaskStatus = vi.fn().mockResolvedValue({});
      let attemptIdx = 0;
      const generatePatchFn = vi.fn().mockImplementation(async () => {
        attemptIdx += 1;
        return {
          patch: JSON.stringify({
            operations: [
              { action: "create", path: `src/fix-${attemptIdx}.js`, content: `export const fix = ${attemptIdx};\n` },
            ],
          }),
          summary: `Attempt fix ${attemptIdx}`,
          usage: null,
        };
      });

      const verifyFn = vi.fn().mockResolvedValue({
        passed: false,
        checks: [{ name: "test", command: "npm test", status: "FAILED", durationMs: 10 }],
        failedCheck: { name: "test" },
        failureCode: ErrorCodes.TEST_FAILED,
        errorMessage: "Test failed",
        errorOutput: "AssertionError: expected 1 to be 2",
      });

      const os = await import("node:os");
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      const ws = await fs.mkdtemp(path.join(os.tmpdir(), "autodev-retry-unit-"));

      try {
        const config = loadConfig({ MAX_RETRIES: "2" });
        await expect(
          executeWithRetry({
            runId: "run-retry-1",
            task: { id: "T-1", title: "Fix math" },
            project: { id: "p-1" },
            contextData: { conventions: "ESM", repoTree: [], contextFiles: [] },
            workspaceDir: ws,
            git: null,
            initialPatch: { patch: "{}", summary: "initial" },
            initialAppliedPatch: { changedFiles: [], diff: "" },
            executor: {},
            config,
            backendClient: { updateRunStatus, updateTaskStatus },
            generatePatchFn,
            verifyFn,
          }),
        ).rejects.toMatchObject({
          code: ErrorCodes.TEST_FAILED,
          details: expect.objectContaining({ needsHuman: true, retriesUsed: 2 }),
        });

        // 1 initial + 2 retries = 3 verification calls, 2 retry patch calls
        expect(verifyFn).toHaveBeenCalledTimes(3);
        expect(generatePatchFn).toHaveBeenCalledTimes(2);
        expect(updateRunStatus).toHaveBeenCalledWith(
          "run-retry-1",
          expect.objectContaining({ status: RunStatuses.NEEDS_HUMAN }),
        );
        expect(updateTaskStatus).toHaveBeenCalledWith(
          "T-1",
          expect.objectContaining({ status: TaskStatuses.NEEDS_HUMAN }),
        );
      } finally {
        await fs.rm(ws, { recursive: true, force: true });
      }
    });
  });

  describe("Scheduler & Git helpers", () => {
    it("evaluates cron expressions in project timezone and prevents duplicate/paused triggers", async () => {
      // 2026-12-09T09:30:00Z is 15:00 in Asia/Kolkata (+05:30)
      const utcDate = new Date("2026-12-09T09:30:00Z");
      const match = matchesCronInTimezone("0 15 * * *", utcDate, "Asia/Kolkata");
      expect(match.matches).toBe(true);

      const store = new Map();
      const fakeRedis = {
        async set(k, v, ...args) {
          if (args.includes("NX") && store.has(k)) return null;
          store.set(k, v);
          return "OK";
        },
        async exists(k) {
          return store.has(k) ? 1 : 0;
        },
      };

      const onTriggerRun = vi.fn().mockResolvedValue({ runId: "r-sched" });
      const config = loadConfig({ SCHEDULER_MODE: "worker", ENABLE_SCHEDULER: "true" });
      const scheduler = new WorkerScheduler({
        config,
        redis: fakeRedis,
        onTriggerRun,
      });

      const project = { id: "p-1", cronExpression: "0 15 * * *", timezone: "Asia/Kolkata", isActive: true };
      const first = await scheduler.evaluateAndTriggerProject(project, utcDate);
      const duplicate = await scheduler.evaluateAndTriggerProject(project, utcDate);
      const paused = await scheduler.evaluateAndTriggerProject({ ...project, id: "p-2", status: "PAUSED" }, utcDate);

      expect(first.triggered).toBe(true);
      expect(duplicate.triggered).toBe(false);
      expect(duplicate.reason).toBe("ALREADY_SCHEDULED_FOR_SLOT");
      expect(paused.triggered).toBe(false);
      expect(onTriggerRun).toHaveBeenCalledTimes(1);
    });

    it("triggers due time-bound scheduledAt tasks once and deduplicates repeat evaluations", async () => {
      const store = new Map();
      const fakeRedis = {
        async set(k, v, ...args) {
          if (args.includes("NX") && store.has(k)) return null;
          store.set(k, v);
          return "OK";
        },
        async exists(k) {
          return store.has(k) ? 1 : 0;
        },
      };

      const enqueueRun = vi.fn().mockResolvedValue({ run: { id: "r-due" } });
      const config = loadConfig({ SCHEDULER_MODE: "worker", ENABLE_SCHEDULER: "true" });
      const scheduler = new WorkerScheduler({
        config,
        redis: fakeRedis,
        backendClient: { enqueueRun },
      });

      const now = new Date("2026-12-10T09:35:00Z");
      const project = {
        id: "p-time",
        isActive: true,
        timezone: "Asia/Kolkata",
        tasks: [
          { taskId: "T-10", status: "todo", priority: "normal", scheduledAt: "2026-12-10T09:30:00Z" },
          { taskId: "T-11", status: "todo", priority: "urgent", scheduledAt: "2026-12-11T09:30:00Z" },
        ],
      };

      const first = await scheduler.evaluateAndTriggerProject(project, now);
      const second = await scheduler.evaluateAndTriggerProject(project, now);

      expect(first.triggered).toBe(true);
      expect(first.taskId).toBe("T-10");
      expect(enqueueRun).toHaveBeenCalledTimes(1);
      expect(enqueueRun).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: "p-time",
          taskId: "T-10",
          trigger: "schedule",
        }),
      );
      expect(second.triggered).toBe(false);
      expect(second.reason).toBe("ALREADY_SCHEDULED_FOR_SLOT");
    });

    it("formats branch names and conventional commit messages properly", () => {
      expect(buildBranchName({ code: "T-001", title: "Add Health Check Endpoint!" })).toBe(
        "autodev/T-001-add-health-check-endpoint",
      );
      const msg = buildCommitMessage({
        task: { code: "T-001", title: "Fix auth bug" },
        summary: "Updated token validation",
        coAuthor: "Dev <dev@example.com>",
      });
      expect(msg).toContain("fix(autodev): Fix auth bug (T-001)");
      expect(msg).toContain("Task-ID: T-001");
      expect(msg).toContain("Co-authored-by: Dev <dev@example.com>");
    });

    it("resolves verification commands from project installCommand/lintCommand/testCommand/buildCommand", async () => {
      const os = await import("node:os");
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      const ws = await fs.mkdtemp(path.join(os.tmpdir(), "autodev-plan-"));
      try {
        const plan = await resolveVerificationPlan({
          workspaceDir: ws,
          project: {
            installCommand: "npm ci",
            lintCommand: "npm run lint",
            testCommand: "npm test",
            buildCommand: "npm run build",
          },
        });
        expect(plan.map((p) => `${p.name}:${p.command}`)).toEqual([
          "install:npm ci",
          "lint:npm run lint",
          "test:npm test",
          "build:npm run build",
        ]);
      } finally {
        await fs.rm(ws, { recursive: true, force: true });
      }
    });
  });
});
