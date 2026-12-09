import { AdminConfig } from "../models/AdminConfig.js";
import { Lock } from "../models/Lock.js";
import { Project } from "../models/Project.js";
import { Run } from "../models/Run.js";
import { RunLog } from "../models/RunLog.js";
import { Task } from "../models/Task.js";
import { User } from "../models/User.js";
import { getRunQueue } from "../config/queue.js";
import { HttpError } from "../utils/http-error.js";

export async function createRun(project, { taskId, trigger }) {
  if (!project.isActive) throw new HttpError(409, "Project is inactive");
  const config = await AdminConfig.findOne({ key: "global" }).lean();
  if (config?.killSwitch) throw new HttpError(503, "Run creation is disabled by the administrator");
  const activeRuns = await Run.countDocuments({ status: { $in: ["queued", "running"] } });
  if (activeRuns >= (config?.maxActiveRuns || 25)) throw new HttpError(429, "Maximum active run limit reached");

  if (project.dailyBudgetPaise > 0) {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const todaySpend = await Run.aggregate([
      { $match: { projectId: project._id, createdAt: { $gte: startOfDay } } },
      { $group: { _id: null, total: { $sum: "$costPaise" } } },
    ]);
    const spentPaise = todaySpend?.[0]?.total || 0;
    if (spentPaise >= project.dailyBudgetPaise) {
      throw new HttpError(429, `Daily AI budget (${project.dailyBudgetPaise} paise) reached for project`);
    }
  }

  let task = null;
  if (taskId) {
    task = await Task.findOne({ projectId: project.id, taskId });
    if (!task) throw new HttpError(404, "Task not found");
    if (task.status === "done") {
      throw new HttpError(409, "Task is already done");
    }
    if (task.status === "in_review") {
      throw new HttpError(409, "Task already has an open Pull Request in review");
    }
    if (["needs_human", "backlog", "blocked"].includes(task.status)) {
      if (trigger === "manual" || trigger === "retry") {
        task.status = "todo";
        task.attempts = 0;
        await task.save();
      } else {
        throw new HttpError(409, `Task is not eligible for scheduled execution (status: ${task.status})`);
      }
    }
  } else {
    const allTasks = await Task.find({ projectId: project.id }).sort({ createdAt: 1 }).lean();
    const doneIds = new Set(allTasks.filter((t) => t.status === "done").map((t) => t.taskId));
    const priorityRank = { urgent: 3, high: 2, normal: 1, low: 0 };
    const nowMs = Date.now();
    const eligible = allTasks.filter((t) => {
      if (t.status !== "todo") return false;
      if (t.scheduledAt && new Date(t.scheduledAt).getTime() > nowMs) return false;
      if ((t.dependsOn || []).some((dep) => !doneIds.has(dep))) return false;
      return true;
    });
    eligible.sort((a, b) => {
      const aDue = a.scheduledAt ? new Date(a.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
      const bDue = b.scheduledAt ? new Date(b.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
      if (aDue !== bDue) return aDue - bDue;
      return (priorityRank[b.priority] ?? 0) - (priorityRank[a.priority] ?? 0);
    });
    task = eligible[0] ? await Task.findById(eligible[0]._id) : null;
    if (!task) throw new HttpError(404, "No eligible todo task found for project");
  }

  const resolvedTaskId = task.taskId;
  const blocked = task.dependsOn.length
    ? await Task.countDocuments({
      projectId: project.id,
      taskId: { $in: task.dependsOn },
      status: { $ne: "done" },
    })
    : 0;
  if (blocked) throw new HttpError(409, "Task dependencies must be completed before starting this run");

  const run = await Run.create({ projectId: project.id, taskId: resolvedTaskId, trigger, status: "queued" });
  try {
    const expiresAt = new Date(Date.now() + (project.timeoutSec + 300) * 1000);
    await Lock.create({ projectId: project.id, runId: run.id, expiresAt });
    await getRunQueue().add("execute", { runId: run.id, attempt: 1 }, {
      attempts: project.maxRetries + 1,
      backoff: { type: "exponential", delay: 5000 },
      jobId: run.id,
    });
  } catch (error) {
    await Lock.deleteOne({ projectId: project.id, runId: run.id });
    run.status = "failed";
    run.errorMessage = "Unable to enqueue run";
    run.completedAt = new Date();
    await run.save();
    await RunLog.create({
      runId: run.id,
      step: "queue",
      level: "error",
      message: run.errorMessage,
    });
    throw error;
  }
  await RunLog.create({ runId: run.id, step: "queue", message: "Run queued" });
  return run;
}

export async function cancelRun(run) {
  if (["succeeded", "failed", "needs_human", "cancelled"].includes(run.status)) {
    throw new HttpError(409, "Run is already complete");
  }
  const queue = getRunQueue();
  const job = await queue.getJob(run.id);
  if (job) {
    const state = await job.getState();
    if (["waiting", "delayed", "paused", "waiting-children"].includes(state)) await job.remove();
  }
  run.status = "cancelled";
  run.completedAt = new Date();
  run.duration = run.startedAt ? run.completedAt.getTime() - run.startedAt.getTime() : 0;
  await run.save();
  await Lock.deleteOne({ projectId: run.projectId, runId: run.id });
  await RunLog.create({ runId: run.id, step: "cancel", level: "warn", message: "Run cancelled" });
  return run;
}

export async function adminStats() {
  const [users, projects, tasks, runs, activeRuns, succeededRuns, failedRuns, costAgg] = await Promise.all([
    User.countDocuments(),
    Project.countDocuments(),
    Task.countDocuments(),
    Run.countDocuments(),
    Run.countDocuments({ status: { $in: ["queued", "running"] } }),
    Run.countDocuments({ status: "succeeded" }),
    Run.countDocuments({ status: "failed" }),
    Run.aggregate([{ $group: { _id: null, total: { $sum: "$costPaise" } } }]),
  ]);
  const totalCostPaise = costAgg?.[0]?.total || 0;
  let queueCounts = { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 };
  try {
    queueCounts = await getRunQueue().getJobCounts("waiting", "active", "delayed", "failed", "completed");
  } catch {
    // Redis may be offline during unit tests
  }
  return {
    users,
    projects,
    tasks,
    runs,
    activeRuns,
    succeededRuns,
    failedRuns,
    totalCostPaise,
    queueCounts,
  };
}

export async function globalLimits() {
  const config = await AdminConfig.findOneAndUpdate(
    { key: "global" },
    { $setOnInsert: { key: "global" } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  return {
    maxActiveRuns: config.maxActiveRuns,
    maxProjectsPerUser: config.maxProjectsPerUser,
    maxTasksPerProject: config.maxTasksPerProject,
    killSwitch: config.killSwitch,
  };
}
