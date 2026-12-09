import { Types } from "mongoose";
import { AdminConfig } from "../models/AdminConfig.js";
import { Lock } from "../models/Lock.js";
import { Project } from "../models/Project.js";
import { Run } from "../models/Run.js";
import { RunLog } from "../models/RunLog.js";
import { Task } from "../models/Task.js";
import { User } from "../models/User.js";
import { Notification } from "../models/Notification.js";
import { requestPatch } from "../services/ai.service.js";
import { createRun } from "../services/run.service.js";
import { HttpError } from "../utils/http-error.js";
import { redactSecrets } from "../utils/redact-secrets.js";
import { decryptToken } from "../utils/tokens.js";

const RUN_STATUS_MAP = new Map([
  ["queued", "queued"],
  ["running", "running"],
  ["succeeded", "succeeded"],
  ["failed", "failed"],
  ["needs_human", "needs_human"],
  ["cancelled", "cancelled"],
]);

const TASK_STATUS_MAP = new Map([
  ["backlog", "backlog"],
  ["todo", "todo"],
  ["in_progress", "in_progress"],
  ["in_review", "in_review"],
  ["needs_human", "needs_human"],
  ["blocked", "blocked"],
]);

const TERMINAL_RUN_STATUSES = new Set(["succeeded", "failed", "needs_human", "cancelled"]);

function normalizeRunStatus(raw) {
  if (typeof raw !== "string") return null;
  return RUN_STATUS_MAP.get(raw.trim().toLowerCase()) || null;
}

function normalizeTaskStatus(raw) {
  if (typeof raw !== "string") return null;
  return TASK_STATUS_MAP.get(raw.trim().toLowerCase()) || null;
}

async function resolveGithubToken(project) {
  if (project?.encryptedGithubToken) {
    try {
      return decryptToken(project.encryptedGithubToken);
    } catch {
      return "";
    }
  }
  if (project?.ownerId) {
    const owner = await User.findById(project.ownerId).select("+encryptedGithubToken");
    if (owner?.encryptedGithubToken) {
      try {
        return decryptToken(owner.encryptedGithubToken);
      } catch {
        return "";
      }
    }
  }
  return "";
}

export async function getInternalRun(request, response) {
  const { runId } = request.params;
  if (!Types.ObjectId.isValid(runId)) throw new HttpError(400, "Invalid run ID");

  const run = await Run.findById(runId);
  if (!run) throw new HttpError(404, "Run not found");

  const project = await Project.findById(run.projectId).select("+encryptedGithubToken");
  if (!project) throw new HttpError(404, "Project not found");

  const [tasks, activeRuns, githubToken, owner] = await Promise.all([
    Task.find({ projectId: project.id }).sort({ createdAt: 1 }),
    Run.find({ projectId: project.id, status: { $in: ["queued", "running"] }, _id: { $ne: run.id } }).lean(),
    resolveGithubToken(project),
    project.ownerId ? User.findById(project.ownerId).select("name email").lean() : Promise.resolve(null),
  ]);

  const targetTask = tasks.find((t) => t.taskId === run.taskId || t.id === run.taskId) || null;
  const projectJson = project.toJSON();

  response.json({
    run: run.toJSON(),
    project: {
      ...projectJson,
      repoUrl: `https://github.com/${projectJson.repoOwner}/${projectJson.repoName}.git`,
      ...(githubToken ? { githubToken } : {}),
    },
    owner: owner ? { name: owner.name, email: owner.email } : null,
    task: targetTask ? targetTask.toJSON() : null,
    tasks: tasks.map((t) => t.toJSON()),
    activeRuns: activeRuns.map((r) => ({ ...r, id: String(r._id) })),
  });
}

export async function updateInternalRun(request, response) {
  const { runId } = request.params;
  if (!Types.ObjectId.isValid(runId)) throw new HttpError(400, "Invalid run ID");

  const run = await Run.findById(runId);
  if (!run) throw new HttpError(404, "Run not found");

  const previousStatus = run.status;
  const body = request.body || {};
  if (body.status !== undefined) {
    const normalized = normalizeRunStatus(body.status);
    if (!normalized) throw new HttpError(400, `Invalid run status: ${body.status}`);
    run.status = normalized;
    if (normalized === "running" && !run.startedAt) {
      run.startedAt = new Date();
    }
    if (TERMINAL_RUN_STATUSES.has(normalized) && !run.completedAt) {
      run.completedAt = new Date();
      run.duration = run.startedAt ? run.completedAt.getTime() - run.startedAt.getTime() : 0;
    }
  }

  if (typeof body.attempts === "number" && body.attempts >= 0) run.attempts = body.attempts;
  if (typeof body.retriesUsed === "number" && body.retriesUsed >= 0) {
    run.retriesUsed = body.retriesUsed;
    run.attempts = Math.max(run.attempts, body.retriesUsed + 1);
  }

  const rawCost = body.costPaise ?? body.cost?.costPaise ?? body.cost?.totalCostPaise;
  if (typeof rawCost === "number" && Number.isFinite(rawCost) && rawCost >= 0) {
    run.costPaise = Math.round(rawCost);
  }

  if (typeof body.branchName === "string") run.branchName = body.branchName;
  if (typeof body.commitSha === "string") run.commitSha = body.commitSha;
  if (typeof body.prNumber === "number" && body.prNumber > 0) run.prNumber = body.prNumber;
  if (typeof body.prUrl === "string") run.prUrl = body.prUrl;

  if (typeof body.diff === "string") {
    run.diff = redactSecrets(body.diff).slice(0, 200000);
  }
  if (body.diffStats && typeof body.diffStats === "object") {
    run.diffStats = {
      filesChanged: Number(body.diffStats.filesChanged) || 0,
      additions: Number(body.diffStats.additions) || 0,
      deletions: Number(body.diffStats.deletions) || 0,
    };
  }
  if (Array.isArray(body.steps)) {
    run.steps = body.steps.slice(0, 50).map((s) => ({
      name: String(s?.name || ""),
      status: String(s?.status || "PENDING"),
      durationMs: typeof s?.durationMs === "number" ? s.durationMs : null,
      detail: redactSecrets(String(s?.detail || "")).slice(0, 500),
    }));
  }
  if (body.tokens && typeof body.tokens === "object") {
    run.tokens = {
      inputTokens: Number(body.tokens.inputTokens) || 0,
      outputTokens: Number(body.tokens.outputTokens) || 0,
    };
  }
  if (Array.isArray(body.contextFiles)) {
    run.contextFiles = body.contextFiles.slice(0, 50).map((c) => String(c));
  }
  if (Array.isArray(body.warnings)) {
    run.warnings = body.warnings.slice(0, 20).map((w) => redactSecrets(String(w)));
  }
  if (Array.isArray(body.checkOutputs)) {
    run.checkOutputs = body.checkOutputs.slice(0, 10).map((c) => ({
      name: String(c?.name || ""),
      status: String(c?.status || ""),
      exitCode: typeof c?.exitCode === "number" ? c.exitCode : null,
      durationMs: typeof c?.durationMs === "number" ? c.durationMs : null,
      output: redactSecrets(String(c?.output || "")).slice(0, 8000),
    }));
  }

  if (body.error?.message || body.errorMessage) {
    run.errorMessage = redactSecrets(String(body.error?.message || body.errorMessage)).slice(0, 2000);
  }

  await run.save();

  const taskUpdate = { lastRunId: run._id };
  if (typeof body.branchName === "string" && body.branchName) {
    taskUpdate.branch = body.branchName;
  }
  await Task.updateOne({ projectId: run.projectId, taskId: run.taskId }, { $set: taskUpdate });

  if (TERMINAL_RUN_STATUSES.has(run.status)) {
    await Lock.deleteOne({ projectId: run.projectId, runId: run.id });

    if (previousStatus !== run.status) {
      const project = await Project.findById(run.projectId);
      if (project) {
        const isGithubAuthError =
          body.errorCode === "GITHUB_AUTH_ERROR" ||
          /GITHUB_AUTH_ERROR|Bad credentials|Invalid GitHub token/i.test(run.errorMessage || "");

        if (isGithubAuthError && project.isActive) {
          project.isActive = false;
          await project.save();
          await Notification.create({
            userId: project.ownerId,
            projectId: project.id,
            runId: run.id,
            type: "auth_error",
            title: `GitHub token expired on ${project.projectName}`,
            message: "Project was auto-paused after a GitHub authentication failure. Please reconnect GitHub.",
          });
        } else if (run.status === "succeeded" && run.prUrl) {
          await Notification.create({
            userId: project.ownerId,
            projectId: project.id,
            runId: run.id,
            type: "pr_opened",
            title: `PR opened for ${run.taskId}`,
            message: `${project.projectName}: Autonomous PR ready for review.`,
            prUrl: run.prUrl,
          });
        } else if (run.status === "needs_human" || run.status === "failed") {
          await Notification.create({
            userId: project.ownerId,
            projectId: project.id,
            runId: run.id,
            type: run.status === "needs_human" ? "needs_human" : "run_failed",
            title: `${run.status === "needs_human" ? "Needs human review" : "Run failed"}: ${run.taskId}`,
            message: run.errorMessage || `${project.projectName} run ended with status ${run.status}.`,
          });
        }
      }
    }
  }

  response.json({ run: run.toJSON() });
}

export async function createInternalRunLog(request, response) {
  const { runId } = request.params;
  if (!Types.ObjectId.isValid(runId)) throw new HttpError(400, "Invalid run ID");

  const runExists = await Run.exists({ _id: runId });
  if (!runExists) throw new HttpError(404, "Run not found");

  const body = request.body || {};
  const step = String(body.step || "worker").slice(0, 120);
  const status = String(body.status || "").slice(0, 40);
  const rawLevel = String(body.level || (status === "FAILED" ? "error" : "info")).toLowerCase();
  const level = ["debug", "info", "warn", "error"].includes(rawLevel) ? rawLevel : "info";
  const message = redactSecrets(String(body.message || step)).slice(0, 10000);

  const log = await RunLog.create({
    runId,
    step,
    level,
    status,
    message,
    duration: typeof body.duration === "number" ? body.duration : null,
    metadata: body.metadata && typeof body.metadata === "object" ? body.metadata : {},
  });

  response.status(201).json({ log: log.toJSON() });
}

export async function updateInternalTask(request, response) {
  const { taskId } = request.params;
  const body = request.body || {};

  let task = null;
  if (Types.ObjectId.isValid(taskId)) {
    task = await Task.findById(taskId);
  }
  if (!task) {
    const filter = body.projectId ? { projectId: body.projectId, taskId } : { taskId };
    task = await Task.findOne(filter);
  }
  if (!task) throw new HttpError(404, "Task not found");

  if (body.status !== undefined) {
    if (String(body.status).trim().toLowerCase() === "done") {
      throw new HttpError(403, "Worker cannot mark tasks done directly; tasks become done on PR merge");
    }
    const normalized = normalizeTaskStatus(body.status);
    if (!normalized) throw new HttpError(400, `Invalid task status: ${body.status}`);
    if (normalized === "in_progress" && task.status !== "in_progress") {
      task.attempts = (task.attempts || 0) + 1;
    }
    task.status = normalized;
  }

  if (typeof body.prUrl === "string" && body.prUrl) task.prUrl = body.prUrl;
  if (typeof body.prNumber === "number" && body.prNumber > 0) task.prNumber = body.prNumber;

  await task.save();
  response.json({ task: task.toJSON() });
}

export async function getInternalProjectTasks(request, response) {
  const { projectId } = request.params;
  if (!Types.ObjectId.isValid(projectId)) throw new HttpError(400, "Invalid project ID");

  const project = await Project.findById(projectId);
  if (!project) throw new HttpError(404, "Project not found");

  const [tasks, activeRuns] = await Promise.all([
    Task.find({ projectId }).sort({ createdAt: 1 }),
    Run.find({ projectId, status: { $in: ["queued", "running"] } }).lean(),
  ]);

  response.json({
    project: project.toJSON(),
    tasks: tasks.map((t) => t.toJSON()),
    activeRuns: activeRuns.map((r) => ({ ...r, id: String(r._id) })),
  });
}

export async function getInternalKillSwitch(request, response) {
  const { projectId, runId } = request.query;
  const config = await AdminConfig.findOne({ key: "global" }).lean();
  const globalPaused = Boolean(config?.killSwitch);

  let projectPaused = false;
  if (projectId && Types.ObjectId.isValid(String(projectId))) {
    const project = await Project.findById(projectId).select("isActive").lean();
    if (project && project.isActive === false) {
      projectPaused = true;
    }
  }

  let runCancelled = false;
  if (runId && Types.ObjectId.isValid(String(runId))) {
    const run = await Run.findById(runId).select("status").lean();
    if (run && run.status === "cancelled") {
      runCancelled = true;
    }
  }

  response.json({ globalPaused, projectPaused, runCancelled });
}

export async function generateInternalPatch(request, response) {
  const payload = { ...(request.body || {}) };
  if (!payload.apiKey && payload.runId && Types.ObjectId.isValid(String(payload.runId))) {
    const run = await Run.findById(payload.runId).select("projectId").lean();
    if (run?.projectId) {
      const project = await Project.findById(run.projectId).select("ownerId conventions").lean();
      if (project) {
        if (!payload.conventions && project.conventions) {
          payload.conventions = project.conventions;
        }
        if (project.ownerId) {
          const owner = await User.findById(project.ownerId).select("+encryptedAiApiKey");
          if (owner?.encryptedAiApiKey) {
            try {
              payload.apiKey = decryptToken(owner.encryptedAiApiKey);
            } catch {
              // Ignore decryption fallback
            }
          }
        }
      }
    }
  }
  const result = await requestPatch(payload);
  response.json(result);
}

export async function getScheduledProjects(_request, response) {
  const projects = await Project.find({ isActive: true }).lean();
  const projectIds = projects.map((p) => p._id);
  const allTasks = projectIds.length
    ? await Task.find({ projectId: { $in: projectIds } }).sort({ createdAt: 1 }).lean()
    : [];

  const tasksByProject = new Map();
  for (const t of allTasks) {
    const key = String(t.projectId);
    if (!tasksByProject.has(key)) tasksByProject.set(key, []);
    tasksByProject.get(key).push({ ...t, id: String(t._id) });
  }

  const eligibleProjects = projects.filter((p) => {
    const tasks = tasksByProject.get(String(p._id)) || [];
    const hasScheduledTask = tasks.some((t) => t.status === "todo" && t.scheduledAt);
    return Boolean(p.cron) || (p.scheduleIntervalMinutes || 0) > 0 || hasScheduledTask;
  });

  response.json({
    projects: eligibleProjects.map((p) => ({
      ...p,
      id: String(p._id),
      cronExpression: p.cron,
      tasks: tasksByProject.get(String(p._id)) || [],
    })),
  });
}

export async function createInternalRun(request, response) {
  const { projectId, taskId, trigger = "schedule" } = request.body || {};
  if (!projectId || !Types.ObjectId.isValid(String(projectId))) {
    throw new HttpError(400, "Valid projectId is required");
  }

  const project = await Project.findById(projectId);
  if (!project) throw new HttpError(404, "Project not found");

  const rawTrigger = String(trigger || "schedule").toLowerCase();
  const normalizedTrigger = rawTrigger === "scheduled" ? "schedule" : ["manual", "schedule", "retry"].includes(rawTrigger) ? rawTrigger : "schedule";

  const run = await createRun(project, { taskId: taskId || undefined, trigger: normalizedTrigger });
  response.status(202).json({ run: run.toJSON() });
}
