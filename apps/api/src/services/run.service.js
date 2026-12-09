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
  const task = await Task.findOne({ projectId: project.id, taskId });
  if (!task) throw new HttpError(404, "Task not found");
  const blocked = task.dependsOn.length
    ? await Task.countDocuments({
      projectId: project.id,
      taskId: { $in: task.dependsOn },
      status: { $ne: "done" },
    })
    : 0;
  if (blocked) throw new HttpError(409, "Task dependencies must be completed before starting this run");

  const run = await Run.create({ projectId: project.id, taskId, trigger, status: "queued" });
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
  return { users, projects, tasks, runs, activeRuns, succeededRuns, failedRuns, totalCostPaise };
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
