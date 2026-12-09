const PRIORITIES = {
  critical: 5,
  urgent: 5,
  highest: 5,
  p0: 5,
  high: 4,
  p1: 4,
  medium: 3,
  normal: 3,
  p2: 3,
  low: 2,
  p3: 2,
  lowest: 1,
  p4: 1,
};

function isComplete(dependency) {
  const status =
    typeof dependency === "string" ? dependency : dependency?.status;
  return ["DONE", "COMPLETED", "MERGED"].includes(String(status).toUpperCase());
}

export function getEligibilityFailure(task, project, conflictingRun = false) {
  if (String(task?.status).toUpperCase() !== "TODO") return "task_not_todo";
  if (!project?.active) return "project_inactive";
  const dependencies = task?.dependencies ?? [];
  if (!Array.isArray(dependencies) || !dependencies.every(isComplete)) {
    return "dependencies_incomplete";
  }
  const attempts = Number(task.attempts ?? task.attempt ?? 0);
  const maximum = Number(task.maxAttempts ?? task.max_attempts ?? 3);
  if (
    !Number.isFinite(attempts) ||
    !Number.isFinite(maximum) ||
    attempts >= maximum
  ) {
    return "attempt_limit_reached";
  }
  if (conflictingRun || task.conflictingRun || task.hasConflictingRun) {
    return "conflicting_run";
  }
  return null;
}

function priorityValue(priority) {
  if (typeof priority === "number" && Number.isFinite(priority))
    return priority;
  return PRIORITIES[String(priority || "medium").toLowerCase()] ?? 0;
}

export function selectNextTask(tasks, project = { active: true }) {
  if (!Array.isArray(tasks)) throw new TypeError("tasks must be an array");
  return (
    tasks
      .filter(
        (task) => !getEligibilityFailure(task, project, task?.conflictingRun),
      )
      .sort((left, right) => {
        const priorityDifference =
          priorityValue(right.priority) - priorityValue(left.priority);
        if (priorityDifference !== 0) return priorityDifference;
        return String(left.createdAt || "").localeCompare(
          String(right.createdAt || ""),
        );
      })[0] ?? null
  );
}

export function assertClaimedTaskEligible(payload) {
  const task =
    payload?.task &&
    (payload.claimedFromStatus || payload.attemptCountBeforeClaim !== undefined)
      ? {
          ...payload.task,
          status: payload.claimedFromStatus || payload.task.status,
          attempts:
            payload.attemptCountBeforeClaim ??
            payload.task.attempts ??
            payload.task.attempt,
        }
      : payload?.task;
  const project = payload?.project;
  const reason = getEligibilityFailure(
    task,
    project,
    payload?.conflictingRun || false,
  );
  if (reason) {
    throw new Error(`Backend claimed an ineligible task: ${reason}`);
  }
  if (!payload.runId || !project.id || !task.id) {
    throw new Error(
      "Claim response must include runId, project.id, and task.id",
    );
  }
  return payload;
}
