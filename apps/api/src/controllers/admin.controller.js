import { AdminConfig } from "../models/AdminConfig.js";
import { Project } from "../models/Project.js";
import { Run } from "../models/Run.js";
import { Task } from "../models/Task.js";
import { adminStats, globalLimits } from "../services/run.service.js";
import { HttpError } from "../utils/http-error.js";

export async function stats(_request, response) {
  response.json({ stats: await adminStats() });
}

export async function limits(_request, response) {
  response.json({ limits: await globalLimits() });
}

export async function updateLimits(request, response) {
  const config = await AdminConfig.findOneAndUpdate(
    { key: "global" },
    { $set: request.validated, $setOnInsert: { key: "global" } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  );
  response.json({ limits: presentLimits(config) });
}

export async function setKillSwitch(request, response) {
  const config = await AdminConfig.findOneAndUpdate(
    { key: "global" },
    { $set: { killSwitch: request.validated.enabled }, $setOnInsert: { key: "global" } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  );
  response.json({ enabled: config.killSwitch });
}

export async function listAllProjects(_request, response) {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const [projects, taskAgg, todayCostAgg, activeAgg] = await Promise.all([
    Project.find({}).populate("ownerId", "name email").sort({ createdAt: -1 }),
    Task.aggregate([{ $group: { _id: "$projectId", count: { $sum: 1 } } }]),
    Run.aggregate([
      { $match: { createdAt: { $gte: startOfDay } } },
      { $group: { _id: "$projectId", costPaise: { $sum: "$costPaise" } } },
    ]),
    Run.aggregate([
      { $match: { status: { $in: ["queued", "running"] } } },
      { $group: { _id: "$projectId", count: { $sum: 1 } } },
    ]),
  ]);

  const taskMap = new Map(taskAgg.map((t) => [String(t._id), t.count]));
  const costMap = new Map(todayCostAgg.map((c) => [String(c._id), c.costPaise]));
  const activeMap = new Map(activeAgg.map((a) => [String(a._id), a.count]));

  response.json({
    projects: projects.map((p) => ({
      ...p.toJSON(),
      owner: p.ownerId && typeof p.ownerId === "object"
        ? { id: String(p.ownerId._id), name: p.ownerId.name, email: p.ownerId.email }
        : null,
      taskCount: taskMap.get(String(p._id)) || 0,
      todayCostPaise: costMap.get(String(p._id)) || 0,
      activeRuns: activeMap.get(String(p._id)) || 0,
    })),
  });
}

export async function updateAdminProject(request, response) {
  const project = await Project.findById(request.params.id);
  if (!project) throw new HttpError(404, "Project not found");

  const body = request.body || {};
  if (typeof body.isActive === "boolean") project.isActive = body.isActive;
  if (typeof body.dailyBudgetPaise === "number" && body.dailyBudgetPaise >= 0) {
    project.dailyBudgetPaise = Math.round(body.dailyBudgetPaise);
  }
  if (typeof body.maxRetries === "number" && body.maxRetries >= 0 && body.maxRetries <= 10) {
    project.maxRetries = Math.round(body.maxRetries);
  }
  if (
    typeof body.autonomy === "string" &&
    ["manual", "review", "autonomous", "PR_ONLY", "DRY_RUN", "AUTO_MERGE_IF_GREEN"].includes(
      body.autonomy,
    )
  ) {
    project.autonomy = body.autonomy;
  }

  await project.save();
  response.json({ project: project.toJSON() });
}

function presentLimits(config) {
  return {
    maxActiveRuns: config.maxActiveRuns,
    maxProjectsPerUser: config.maxProjectsPerUser,
    maxTasksPerProject: config.maxTasksPerProject,
    killSwitch: config.killSwitch,
  };
}
