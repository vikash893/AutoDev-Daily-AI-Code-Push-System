import { ErrorCodes, TaskStatuses, WorkerError } from "../errors.js";

/**
 * Normalizes task status across lowercase (@autodev/contracts) and uppercase (worker spec) representations.
 * @param {string | undefined} status
 * @returns {string}
 */
export function normalizeTaskStatus(status) {
  if (typeof status !== "string") return "";
  return status.trim().toUpperCase();
}

function getTaskId(task) {
  return String(task?.taskId ?? task?.id ?? task?._id ?? "");
}

const STRING_PRIORITY_RANK = {
  critical: 0,
  p0: 0,
  urgent: 1,
  highest: 1,
  high: 2,
  p1: 2,
  normal: 3,
  medium: 3,
  p2: 3,
  low: 4,
  p3: 4,
  lowest: 5,
  p4: 5,
};

function numericPriority(priority) {
  if (typeof priority === "number" && Number.isFinite(priority)) return priority;
  if (typeof priority === "string") {
    const key = priority.trim().toLowerCase();
    if (STRING_PRIORITY_RANK[key] !== undefined) return STRING_PRIORITY_RANK[key];
    const parsed = Number(key);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Number.MAX_SAFE_INTEGER;
}

function getDependencyIds(task) {
  const deps = task?.dependencies ?? task?.dependsOn ?? task?.blockedBy ?? [];
  if (!Array.isArray(deps)) return [];
  return deps
    .map((dep) => {
      if (typeof dep === "string" || typeof dep === "number") return String(dep);
      if (dep && typeof dep === "object") return String(dep.id ?? dep._id ?? dep.taskId ?? "");
      return "";
    })
    .filter(Boolean);
}

/**
 * Detects dependency cycles across tasks using 3-color DFS.
 * Returns both the set of task IDs participating in or transitively blocked by a cycle,
 * and human-readable cycle paths.
 *
 * @param {Map<string, object>} taskById
 */
export function detectDependencyCycles(taskById) {
  const state = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = visited
  const cyclicIds = new Set();
  const cycles = [];

  function dfs(taskId, stack) {
    const currentState = state.get(taskId) ?? 0;
    if (currentState === 2) return cyclicIds.has(taskId);
    if (currentState === 1) {
      const cycleStart = stack.indexOf(taskId);
      const cyclePath = cycleStart >= 0 ? [...stack.slice(cycleStart), taskId] : [taskId];
      cycles.push(cyclePath);
      for (const id of cyclePath) {
        cyclicIds.add(id);
      }
      return true;
    }

    state.set(taskId, 1);
    const task = taskById.get(taskId);
    const deps = task ? getDependencyIds(task) : [];
    let hitsCycle = false;

    for (const depId of deps) {
      if (!taskById.has(depId)) continue;
      if (dfs(depId, [...stack, taskId])) {
        hitsCycle = true;
      }
    }

    if (hitsCycle) {
      cyclicIds.add(taskId);
    }
    state.set(taskId, 2);
    return hitsCycle;
  }

  for (const taskId of taskById.keys()) {
    if (!state.has(taskId)) {
      dfs(taskId, []);
    }
  }

  return { cyclicIds, cycles };
}

/**
 * Evaluates a list of tasks and picks the highest-priority eligible task.
 *
 * Eligibility rules:
 * - Project must be active (not paused/inactive/archived)
 * - Task status must be TODO
 * - All dependencies must be DONE (no missing, incomplete, or cyclic dependencies)
 * - Attempts must be below maxAttempts
 * - No open conflicting PR on the task
 * - No active conflicting run on the task
 *
 * Priority: lower numeric value means higher priority (e.g. 1 before 2).
 *
 * @param {object} params
 * @param {Array<object>} [params.tasks=[]]
 * @param {object} [params.project={}]
 * @param {Array<object>} [params.activeRuns=[]]
 * @param {Array<object>} [params.openPullRequests=[]]
 * @param {number} [params.defaultMaxAttempts=3]
 */
export function pickNextTask({
  tasks = [],
  project = {},
  activeRuns = [],
  openPullRequests = [],
  defaultMaxAttempts = 3,
  respectSchedule = false,
  now = new Date(),
} = {}) {
  if (!Array.isArray(tasks)) {
    throw new WorkerError(ErrorCodes.TASK_PICKER_ERROR, "Tasks collection must be an array");
  }

  const projectActive =
    project?.isActive !== false &&
    project?.paused !== true &&
    project?.isPaused !== true &&
    !["PAUSED", "INACTIVE", "ARCHIVED"].includes(String(project?.status || "").toUpperCase());

  if (!projectActive) {
    return {
      selectedTask: null,
      eligibleTasks: [],
      skippedReasons: tasks.map((t) => ({ taskId: getTaskId(t), reason: "PROJECT_INACTIVE" })),
      cycles: [],
    };
  }

  if (tasks.length === 0) {
    return {
      selectedTask: null,
      eligibleTasks: [],
      skippedReasons: [],
      cycles: [],
    };
  }

  const taskById = new Map();
  for (const task of tasks) {
    const primaryId = getTaskId(task);
    if (primaryId) taskById.set(primaryId, task);
    if (task?.id) taskById.set(String(task.id), task);
    if (task?._id) taskById.set(String(task._id), task);
    if (task?.taskId) taskById.set(String(task.taskId), task);
  }

  const { cyclicIds, cycles } = detectDependencyCycles(taskById);

  const activeRunTaskIds = new Set(
    (activeRuns || [])
      .filter((run) => {
        const st = String(run?.status || "").toUpperCase();
        return st === "QUEUED" || st === "RUNNING" || st === "";
      })
      .map((run) => String(run?.taskId ?? ""))
      .filter(Boolean),
  );

  const openPrTaskIds = new Set(
    (openPullRequests || [])
      .filter((pr) => String(pr?.state || pr?.status || "open").toLowerCase() === "open")
      .map((pr) => String(pr?.taskId ?? ""))
      .filter(Boolean),
  );

  const eligibleTasks = [];
  const skippedReasons = [];

  for (const task of tasks) {
    const taskId = getTaskId(task);
    if (!taskId) {
      skippedReasons.push({ taskId: "", reason: "MISSING_TASK_ID" });
      continue;
    }

    const status = normalizeTaskStatus(task.status);
    if (status !== TaskStatuses.TODO) {
      skippedReasons.push({ taskId, reason: `STATUS_${status || "UNKNOWN"}` });
      continue;
    }

    const attempts = Number(task.attempts ?? task.attemptCount ?? 0);
    const maxAttempts = Number(task.maxAttempts ?? project?.maxAttempts ?? defaultMaxAttempts);
    if (attempts >= maxAttempts) {
      skippedReasons.push({ taskId, reason: "ATTEMPTS_EXHAUSTED" });
      continue;
    }

    const hasOpenPr =
      Boolean(task.hasOpenPr) ||
      Boolean(task.openPr) ||
      (Boolean(task.prUrl) && String(task.prStatus || "open").toLowerCase() === "open") ||
      openPrTaskIds.has(taskId) ||
      (task.id ? openPrTaskIds.has(String(task.id)) : false);
    if (hasOpenPr) {
      skippedReasons.push({ taskId, reason: "OPEN_PR_CONFLICT" });
      continue;
    }

    const hasActiveRun =
      Boolean(task.activeRunId) ||
      Boolean(task.hasActiveRun) ||
      activeRunTaskIds.has(taskId) ||
      (task.id ? activeRunTaskIds.has(String(task.id)) : false);
    if (hasActiveRun) {
      skippedReasons.push({ taskId, reason: "ACTIVE_RUN_CONFLICT" });
      continue;
    }

    if (cyclicIds.has(taskId)) {
      skippedReasons.push({ taskId, reason: "DEPENDENCY_CYCLE" });
      continue;
    }

    const deps = getDependencyIds(task);
    let dependencyBlocked = false;
    for (const depId of deps) {
      const depTask = taskById.get(depId);
      if (!depTask || normalizeTaskStatus(depTask.status) !== TaskStatuses.DONE) {
        dependencyBlocked = true;
        break;
      }
    }
    if (dependencyBlocked) {
      skippedReasons.push({ taskId, reason: "BLOCKED_BY_DEPENDENCY" });
      continue;
    }

    if (respectSchedule && task.scheduledAt) {
      const scheduledMs = Date.parse(task.scheduledAt);
      const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
      if (Number.isFinite(scheduledMs) && Number.isFinite(nowMs) && scheduledMs > nowMs) {
        skippedReasons.push({
          taskId,
          reason: "SCHEDULED_FOR_FUTURE",
          scheduledAt: task.scheduledAt,
        });
        continue;
      }
    }

    eligibleTasks.push(task);
  }

  eligibleTasks.sort((a, b) => {
    if (respectSchedule) {
      const sa = a.scheduledAt ? Date.parse(a.scheduledAt) : Number.MAX_SAFE_INTEGER;
      const sb = b.scheduledAt ? Date.parse(b.scheduledAt) : Number.MAX_SAFE_INTEGER;
      if (sa !== sb && Number.isFinite(sa) && Number.isFinite(sb)) return sa - sb;
    }

    const pa = numericPriority(a.priority);
    const pb = numericPriority(b.priority);
    if (pa !== pb) return pa - pb;

    const ca = a.createdAt ? Date.parse(a.createdAt) : 0;
    const cb = b.createdAt ? Date.parse(b.createdAt) : 0;
    if (ca !== cb && Number.isFinite(ca) && Number.isFinite(cb)) return ca - cb;

    return getTaskId(a).localeCompare(getTaskId(b));
  });

  return {
    selectedTask: eligibleTasks[0] ?? null,
    eligibleTasks,
    skippedReasons,
    cycles,
  };
}

/**
 * Resolves the target task for a run:
 * - If `run.task` is already provided and valid, validates/returns it.
 * - Otherwise fetches project tasks from backendClient and picks the highest-priority eligible task
 *   (or picks the specific `run.taskId` if explicitly targeted and eligible).
 */
export async function pickTaskForRun({ run = {}, project = {}, backendClient, defaultMaxAttempts = 3 }) {
  if (run.task && typeof run.task === "object") {
    const taskId = getTaskId(run.task) || String(run.taskId || "");
    const status = normalizeTaskStatus(run.task.status);
    const isManualRetry = ["manual", "retry"].includes(String(run.trigger || "").toLowerCase());
    const allowedStatuses = new Set([TaskStatuses.TODO, TaskStatuses.IN_PROGRESS]);
    if (isManualRetry) {
      allowedStatuses.add(TaskStatuses.NEEDS_HUMAN);
      allowedStatuses.add("BACKLOG");
      allowedStatuses.add("BLOCKED");
    }
    if (status && !allowedStatuses.has(status)) {
      throw new WorkerError(
        ErrorCodes.TASK_PICKER_ERROR,
        `Provided task "${taskId}" has ineligible status "${status}"`,
        { details: { taskId, status } },
      );
    }
    return {
      selectedTask: run.task,
      eligibleTasks: [run.task],
      skippedReasons: [],
      cycles: [],
    };
  }

  const projectId = String(run.projectId || project?.id || project?._id || "");
  let tasks = Array.isArray(run.tasks) ? run.tasks : null;
  let activeRuns = Array.isArray(run.activeRuns) ? run.activeRuns : [];
  let openPullRequests = Array.isArray(run.openPullRequests) ? run.openPullRequests : [];

  if (!tasks && backendClient && projectId) {
    const payload = await backendClient.getProjectTasks(projectId);
    if (Array.isArray(payload)) {
      tasks = payload;
    } else if (payload && Array.isArray(payload.tasks)) {
      tasks = payload.tasks;
      if (Array.isArray(payload.activeRuns)) activeRuns = payload.activeRuns;
      if (Array.isArray(payload.openPullRequests)) openPullRequests = payload.openPullRequests;
    }
  }

  if (!tasks) {
    throw new WorkerError(
      ErrorCodes.TASK_PICKER_ERROR,
      `No tasks available to pick for run "${run.runId || "unknown"}"`,
      { details: { projectId, runId: run.runId } },
    );
  }

  const result = pickNextTask({
    tasks,
    project: run.project || project,
    activeRuns,
    openPullRequests,
    defaultMaxAttempts,
  });

  if (run.taskId) {
    const target = result.eligibleTasks.find(
      (t) => getTaskId(t) === String(run.taskId) || String(t.id ?? t._id ?? "") === String(run.taskId),
    );
    if (!target) {
      const reason =
        result.skippedReasons.find((r) => r.taskId === String(run.taskId))?.reason || "NOT_FOUND_OR_INELIGIBLE";
      throw new WorkerError(
        ErrorCodes.TASK_PICKER_ERROR,
        `Requested task "${run.taskId}" is not eligible (${reason})`,
        { details: { taskId: run.taskId, reason } },
      );
    }
    return { ...result, selectedTask: target };
  }

  return result;
}
