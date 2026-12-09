import {
  Repository,
  Task,
  TaskExecution,
  TaskRepository,
} from "../models/index.js";
import { runTrackedAgentCall } from "../services/aiClient.service.js";
import { redactText } from "../utils/redact.js";

const WORKER_STATUS_TO_EXEC_STATUS = {
  QUEUED: "queued",
  RUNNING: "generating",
  SUCCEEDED: "awaiting_approval",
  FAILED: "failed",
  NEEDS_HUMAN: "needs_human",
  CANCELLED: "cancelled",
};

export async function getActiveProjects(_req, res, next) {
  try {
    const repos = await Repository.find({ active: true, isConnected: true }).lean();
    res.json(
      repos.map((repo) => ({
        id: String(repo._id),
        active: Boolean(repo.active),
        timezone: repo.timezone || "UTC",
        schedule: { cron: repo.schedule?.cron || "0 2 * * *" },
        repositoryUrl: repo.htmlUrl,
        defaultBranch: repo.selectedBranch || repo.defaultBranch || "main",
        checks: repo.checks || {},
      })),
    );
  } catch (error) {
    next(error);
  }
}

export async function getEligibleTasks(req, res, next) {
  try {
    const projectId = req.params.projectId;
    const repoLinks = await TaskRepository.find({
      repositoryId: projectId,
      status: { $in: ["queued", "scheduled"] },
    }).lean();

    const taskIds = repoLinks.map((l) => l.taskId);
    const tasks = await Task.find({
      _id: { $in: taskIds },
      workerStatus: "TODO",
    }).lean();

    const activeExecs = await TaskExecution.find({
      repositoryId: projectId,
      status: {
        $in: ["analyzing", "generating", "reviewing", "testing", "fixing"],
      },
    })
      .select("taskId")
      .lean();
    const conflictingSet = new Set(activeExecs.map((e) => String(e.taskId)));

    res.json({
      tasks: tasks.map((t) => ({
        id: String(t._id),
        title: t.title,
        description: t.prompt,
        status: t.workerStatus || "TODO",
        dependencies: [],
        priority: t.priority,
        attempts: t.attempts || 0,
        maxAttempts: t.maxAttempts || 3,
        fileHints: t.fileHints || [],
        conflictingRun: conflictingSet.has(String(t._id)),
        createdAt: t.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
}

export async function claimProjectTask(req, res, next) {
  try {
    const { projectId, taskId } = req.params;
    const repo = await Repository.findById(projectId).lean();
    if (!repo || !repo.active) {
      return res.status(204).send();
    }

    const taskRepo = await TaskRepository.findOne({
      taskId,
      repositoryId: projectId,
    });
    if (!taskRepo) {
      return res.status(204).send();
    }

    const task = await Task.findOneAndUpdate(
      {
        _id: taskId,
        workerStatus: "TODO",
        $expr: { $lt: ["$attempts", "$maxAttempts"] },
      },
      {
        $set: { workerStatus: "IN_PROGRESS", status: "running" },
        $inc: { attempts: 1 },
      },
      { returnDocument: "before" },
    );

    if (!task) {
      return res.status(204).send();
    }

    const execution = await TaskExecution.create({
      taskId: task._id,
      taskRepositoryId: taskRepo._id,
      repositoryId: repo._id,
      userId: task.userId,
      trigger: "worker",
      status: "queued",
      currentStep: "TASK_ANALYSIS",
      baseBranch: taskRepo.baseBranch || repo.defaultBranch || "main",
      proposedBranch: taskRepo.workingBranch || `autodev/task-${String(task._id).slice(-6)}`,
    });

    taskRepo.latestExecutionId = execution._id;
    taskRepo.status = "running";
    await taskRepo.save();

    return res.json({
      runId: String(execution._id),
      claimedFromStatus: "TODO",
      attemptCountBeforeClaim: task.attempts || 0,
      task: {
        id: String(task._id),
        title: task.title,
        description: task.prompt,
        status: "IN_PROGRESS",
        dependencies: [],
        priority: task.priority,
        attempts: (task.attempts || 0) + 1,
        maxAttempts: task.maxAttempts || 3,
        fileHints: task.fileHints || [],
      },
      project: {
        id: String(repo._id),
        active: Boolean(repo.active),
        repositoryUrl: repo.htmlUrl,
        defaultBranch: repo.selectedBranch || repo.defaultBranch || "main",
        checks: repo.checks || {},
      },
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateWorkerRun(req, res, next) {
  try {
    const { runId } = req.params;
    const { status, summary, failure, branch, pullRequest } = req.body || {};
    const mappedStatus = WORKER_STATUS_TO_EXEC_STATUS[status] || "running";

    const execution = await TaskExecution.findById(runId);
    if (!execution) {
      return res.status(404).json({ message: "Run not found" });
    }

    execution.status = mappedStatus;
    if (status === "RUNNING" && !execution.startedAt) {
      execution.startedAt = new Date();
    }
    if (["SUCCEEDED", "FAILED", "NEEDS_HUMAN", "CANCELLED"].includes(status)) {
      execution.completedAt = new Date();
    }
    if (summary) {
      execution.finalSummary = {
        ...execution.finalSummary,
        explanation: summary,
      };
    }
    if (failure) {
      execution.error = {
        code: failure.code || "WORKER_FAILURE",
        message: redactText(failure.message || ""),
        step: "TESTING",
      };
    }
    if (branch) {
      execution.proposedBranch = branch;
    }
    if (pullRequest?.url) {
      execution.delivery = {
        ...execution.delivery,
        pullRequestUrl: pullRequest.url,
        pullRequestNumber: pullRequest.number,
      };
    }
    await execution.save();

    if (status === "NEEDS_HUMAN") {
      await Task.updateOne(
        { _id: execution.taskId },
        { $set: { workerStatus: "NEEDS_HUMAN", status: "needs_human" } },
      );
    }

    return res.json({ id: String(execution._id), status: execution.status });
  } catch (error) {
    return next(error);
  }
}

export async function appendWorkerRunLog(req, res, next) {
  try {
    const { runId } = req.params;
    const { step, level = "info", message = "", metadata = {}, timestamp } =
      req.body || {};

    await TaskExecution.findByIdAndUpdate(runId, {
      $push: {
        logs: {
          step: step || "WORKER",
          level: ["info", "warn", "error", "success"].includes(level)
            ? level
            : "info",
          message: redactText(message),
          metadata,
          timestamp: timestamp ? new Date(timestamp) : new Date(),
        },
      },
    });

    res.status(201).json({ logged: true });
  } catch (error) {
    next(error);
  }
}

export async function generateWorkerPatch(req, res, next) {
  try {
    const { runId } = req.body || {};
    const execution = runId ? await TaskExecution.findById(runId).lean() : null;
    const result = await runTrackedAgentCall({
      executionId: execution?._id || null,
      taskId: execution?.taskId || null,
      repositoryId: execution?.repositoryId || null,
      userId: execution?.userId || null,
      agentRole: (req.body?.attempt || 1) > 1 ? "fixer" : "coder",
      attempt: req.body?.attempt || 1,
      endpointPath: "/api/v1/ai/generate-patch",
      payload: req.body,
    });
    res.json({ patch: result.patch });
  } catch (error) {
    next(error);
  }
}
