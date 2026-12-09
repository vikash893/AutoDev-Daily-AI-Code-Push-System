import { describe, expect, it } from "vitest";
import { detectDependencyCycles, pickNextTask, pickTaskForRun } from "../../src/pipeline/picker.js";

describe("Task Picker", () => {
  it("handles empty task lists", () => {
    const result = pickNextTask({ tasks: [], project: { id: "p1", isActive: true } });
    expect(result.selectedTask).toBeNull();
    expect(result.eligibleTasks).toEqual([]);
  });

  it("returns null for inactive or paused projects", () => {
    const result = pickNextTask({
      tasks: [{ id: "T-1", status: "TODO", priority: 1 }],
      project: { id: "p1", status: "PAUSED" },
    });
    expect(result.selectedTask).toBeNull();
    expect(result.skippedReasons[0].reason).toBe("PROJECT_INACTIVE");
  });

  it("selects highest-priority eligible TODO task (lower number = higher priority)", () => {
    const result = pickNextTask({
      project: { id: "p1", isActive: true },
      tasks: [
        { id: "T-1", status: "IN_PROGRESS", priority: 1 },
        { id: "T-2", status: "TODO", priority: 5 },
        { id: "T-3", status: "TODO", priority: 2 },
        { id: "T-4", status: "DONE", priority: 1 },
      ],
    });
    expect(result.selectedTask?.id).toBe("T-3");
    expect(result.eligibleTasks.map((t) => t.id)).toEqual(["T-3", "T-2"]);
  });

  it("blocks tasks with incomplete or missing dependencies and allows tasks whose dependencies are DONE", () => {
    const result = pickNextTask({
      project: { id: "p1", isActive: true },
      tasks: [
        { id: "T-1", status: "DONE", priority: 1 },
        { id: "T-2", status: "TODO", priority: 1, dependencies: ["T-999"] },
        { id: "T-3", status: "TODO", priority: 2, dependencies: ["T-2"] },
        { id: "T-4", status: "TODO", priority: 3, dependencies: ["T-1"] },
      ],
    });
    expect(result.selectedTask?.id).toBe("T-4");
    expect(result.skippedReasons).toContainEqual({ taskId: "T-2", reason: "BLOCKED_BY_DEPENDENCY" });
    expect(result.skippedReasons).toContainEqual({ taskId: "T-3", reason: "BLOCKED_BY_DEPENDENCY" });
  });

  it("detects and excludes dependency cycles", () => {
    const tasks = [
      { id: "T-1", status: "TODO", priority: 1, dependencies: ["T-2"] },
      { id: "T-2", status: "TODO", priority: 1, dependencies: ["T-1"] },
      { id: "T-3", status: "TODO", priority: 5, dependencies: [] },
    ];
    const map = new Map(tasks.map((t) => [t.id, t]));
    const { cyclicIds, cycles } = detectDependencyCycles(map);
    expect(cyclicIds.has("T-1")).toBe(true);
    expect(cyclicIds.has("T-2")).toBe(true);
    expect(cycles.length).toBeGreaterThan(0);

    const picked = pickNextTask({ tasks, project: { id: "p1", isActive: true } });
    expect(picked.selectedTask?.id).toBe("T-3");
    expect(picked.skippedReasons).toContainEqual({ taskId: "T-1", reason: "DEPENDENCY_CYCLE" });
    expect(picked.skippedReasons).toContainEqual({ taskId: "T-2", reason: "DEPENDENCY_CYCLE" });
  });

  it("excludes tasks with existing open PRs, conflicting active runs, or exhausted attempts", () => {
    const result = pickNextTask({
      project: { id: "p1", isActive: true },
      activeRuns: [{ taskId: "T-2", status: "RUNNING" }],
      openPullRequests: [{ taskId: "T-3", status: "open" }],
      defaultMaxAttempts: 3,
      tasks: [
        { id: "T-1", status: "TODO", priority: 1, attempts: 3 },
        { id: "T-2", status: "TODO", priority: 1, attempts: 0 },
        { id: "T-3", status: "TODO", priority: 1, attempts: 0 },
        { id: "T-4", status: "TODO", priority: 1, openPr: true },
        { id: "T-5", status: "TODO", priority: 4, attempts: 1 },
      ],
    });
    expect(result.selectedTask?.id).toBe("T-5");
    expect(result.skippedReasons).toContainEqual({ taskId: "T-1", reason: "ATTEMPTS_EXHAUSTED" });
    expect(result.skippedReasons).toContainEqual({ taskId: "T-2", reason: "ACTIVE_RUN_CONFLICT" });
    expect(result.skippedReasons).toContainEqual({ taskId: "T-3", reason: "OPEN_PR_CONFLICT" });
    expect(result.skippedReasons).toContainEqual({ taskId: "T-4", reason: "OPEN_PR_CONFLICT" });
  });

  it("orders string priorities (urgent > high > normal > low) and matches taskId dependencies", () => {
    const result = pickNextTask({
      project: { id: "p1", isActive: true },
      tasks: [
        { id: "mongo-1", taskId: "T-1", status: "done", priority: "low" },
        { id: "mongo-2", taskId: "T-2", status: "todo", priority: "low", dependsOn: ["T-1"] },
        { id: "mongo-3", taskId: "T-3", status: "todo", priority: "normal", dependsOn: ["T-1"] },
        { id: "mongo-4", taskId: "T-4", status: "todo", priority: "urgent", dependsOn: ["T-1"] },
        { id: "mongo-5", taskId: "T-5", status: "todo", priority: "high", dependsOn: ["T-2"] },
      ],
    });
    expect(result.selectedTask?.taskId).toBe("T-4");
    expect(result.eligibleTasks.map((t) => t.taskId)).toEqual(["T-4", "T-3", "T-2"]);
    expect(result.skippedReasons).toContainEqual({ taskId: "T-5", reason: "BLOCKED_BY_DEPENDENCY" });
  });

  it("skips future scheduledAt tasks and prioritizes earliest due task when respectSchedule is true", () => {
    const now = new Date("2026-12-10T10:00:00Z");
    const result = pickNextTask({
      project: { id: "p1", isActive: true },
      respectSchedule: true,
      now,
      tasks: [
        { taskId: "T-1", status: "todo", priority: "low", scheduledAt: "2026-12-10T09:00:00Z" },
        { taskId: "T-2", status: "todo", priority: "urgent", scheduledAt: "2026-12-10T09:30:00Z" },
        { taskId: "T-3", status: "todo", priority: "urgent", scheduledAt: "2026-12-11T09:00:00Z" },
      ],
    });
    expect(result.selectedTask?.taskId).toBe("T-1");
    expect(result.eligibleTasks.map((t) => t.taskId)).toEqual(["T-1", "T-2"]);
    expect(result.skippedReasons).toContainEqual({
      taskId: "T-3",
      reason: "SCHEDULED_FOR_FUTURE",
      scheduledAt: "2026-12-11T09:00:00Z",
    });
  });

  it("allows manual/retry runs on needs_human tasks while rejecting scheduled needs_human and done tasks", async () => {
    const retryPick = await pickTaskForRun({
      run: {
        trigger: "manual",
        task: { taskId: "T-001", status: "needs_human" },
      },
      project: { id: "p1", isActive: true },
    });
    expect(retryPick.selectedTask?.taskId).toBe("T-001");

    await expect(
      pickTaskForRun({
        run: {
          trigger: "schedule",
          task: { taskId: "T-001", status: "needs_human" },
        },
        project: { id: "p1", isActive: true },
      }),
    ).rejects.toThrow(/ineligible status "NEEDS_HUMAN"/);

    await expect(
      pickTaskForRun({
        run: {
          trigger: "manual",
          task: { taskId: "T-001", status: "done" },
        },
        project: { id: "p1", isActive: true },
      }),
    ).rejects.toThrow(/ineligible status "DONE"/);
  });
});
