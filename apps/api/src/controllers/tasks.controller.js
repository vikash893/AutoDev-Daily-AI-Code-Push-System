import { NotFoundError, ValidationError } from "@autodev/shared";
import {
  AgentRun,
  CodeReview,
  GeneratedChange,
  Repository,
  Task,
  TaskExecution,
  TaskRepository,
  TaskSchedule,
  TestResult,
} from "../models/index.js";
import {
  approveAndDeliverExecution,
  buildProposedBranchName,
  drainQueuedExecutionsOnce,
  spawnTaskExecutions,
} from "../services/agentRunner.service.js";
import { logActivity } from "../services/audit.service.js";
import { invalidateUserCaches } from "../services/cache.service.js";
import { createPersistentSchedule } from "../services/scheduler.service.js";
import {
  buildPaginationMeta,
  parsePaginationParams,
} from "../utils/pagination.js";
import {
  approveDeliverySchema,
  createTaskSchema,
} from "../validators/api.validators.js";

export async function listTasks(req, res, next) {
  try {
    const { status = "", repositoryId = "" } = req.query;
    const { page, limit, skip } = parsePaginationParams(req.query, {
      defaultPage: 1,
      defaultLimit: 12,
      maxLimit: 100,
    });

    const filter = { userId: req.user._id };
    if (status && status !== "all") {
      filter.status = status;
    }

    if (repositoryId) {
      const links = await TaskRepository.find({
        userId: req.user._id,
        repositoryId,
      })
        .select("taskId")
        .lean();
      filter._id = { $in: links.map((l) => l.taskId) };
    }

    const [tasks, totalItems] = await Promise.all([
      Task.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Task.countDocuments(filter),
    ]);

    const taskIds = tasks.map((t) => t._id);
    const repoLinks = await TaskRepository.find({ taskId: { $in: taskIds } })
      .populate("repositoryId", "name fullName owner language defaultBranch htmlUrl")
      .lean();

    const linksByTask = new Map();
    for (const link of repoLinks) {
      const key = String(link.taskId);
      if (!linksByTask.has(key)) linksByTask.set(key, []);
      linksByTask.get(key).push({
        ...link,
        id: String(link._id),
        repository: link.repositoryId
          ? { ...link.repositoryId, id: String(link.repositoryId._id) }
          : null,
      });
    }

    res.json({
      tasks: tasks.map((t) => ({
        ...t,
        id: String(t._id),
        repositories: linksByTask.get(String(t._id)) || [],
      })),
      pagination: buildPaginationMeta({ page, limit, totalItems }),
    });
  } catch (error) {
    next(error);
  }
}

export async function createTask(req, res, next) {
  try {
    const input = createTaskSchema.parse(req.body);
    const uniqueRepoIds = [...new Set(input.repositoryIds)];

    const ownedRepos = await Repository.find({
      _id: { $in: uniqueRepoIds },
      userId: req.user._id,
    });

    if (ownedRepos.length !== uniqueRepoIds.length) {
      throw new ValidationError(
        "One or more selected repositories were not found or are unauthorized",
      );
    }

    const scheduleEnabled = Boolean(input.schedule?.enabled);
    const runImmediately =
      input.runImmediately !== undefined
        ? input.runImmediately
        : !scheduleEnabled;

    const task = await Task.create({
      userId: req.user._id,
      title: input.title,
      prompt: input.prompt,
      constraints: input.constraints || "",
      executionMode: input.executionMode,
      priority: input.priority,
      status: runImmediately ? "queued" : "scheduled",
      targetBranch: input.targetBranch || "",
      createNewBranch: input.createNewBranch ?? true,
      expectedCompletionDate: input.expectedCompletionDate
        ? new Date(input.expectedCompletionDate)
        : null,
      fileHints: input.fileHints || [],
      maxRetries: input.maxRetries ?? 2,
      repositoryCount: ownedRepos.length,
    });

    const configMap = new Map(
      (input.repositoryConfigs || []).map((cfg) => [cfg.repositoryId, cfg]),
    );

    for (const repo of ownedRepos) {
      const cfg = configMap.get(String(repo._id)) || {};
      const baseBranch =
        cfg.baseBranch || repo.selectedBranch || repo.defaultBranch || "main";
      const proposedBranch = buildProposedBranchName(task, repo.name);
      const targetBranch =
        cfg.targetBranch ||
        (input.createNewBranch === false && input.targetBranch
          ? input.targetBranch
          : input.targetBranch || proposedBranch);

      await TaskRepository.create({
        taskId: task._id,
        userId: req.user._id,
        repositoryId: repo._id,
        repoFullName: repo.fullName,
        baseBranch,
        targetBranch,
        workingBranch: targetBranch,
        subtaskTitle: cfg.subtaskTitle || "",
        subtaskPrompt: cfg.subtaskPrompt || "",
        status: runImmediately ? "queued" : "scheduled",
      });
    }

    let schedule = null;
    if (scheduleEnabled && input.schedule) {
      schedule = await createPersistentSchedule({
        userId: req.user._id,
        input: {
          taskId: String(task._id),
          name: input.schedule.name || `${task.title} Schedule`,
          scheduleType: input.schedule.scheduleType,
          intervalValue: input.schedule.intervalValue,
          intervalUnit: input.schedule.intervalUnit,
          startDate: input.schedule.startDate,
          endDate: input.schedule.endDate,
          repeatLimit: input.schedule.repeatLimit,
          timezone: input.schedule.timezone,
          stages: input.schedule.stages,
        },
        ipAddress: req.ip,
      });
    }

    let executions = [];
    if (runImmediately) {
      const firstStage =
        schedule?.scheduleType === "roadmap" && schedule.stages?.length
          ? schedule.stages[0]
          : null;
      executions = await spawnTaskExecutions({
        task,
        trigger: "manual",
        scheduleId: schedule?._id || null,
        scheduleStageIndex: firstStage ? 0 : null,
        scheduleStageTitle: firstStage
          ? `Day/Stage ${firstStage.stepNumber}: ${firstStage.title}`
          : "",
        effectivePromptOverride: firstStage
          ? `${task.prompt}\n\n--- CURRENT SCHEDULED STAGE (Day/Stage ${firstStage.stepNumber}: ${firstStage.title}) ---\n${firstStage.prompt}`
          : task.prompt,
      });

      if (firstStage && schedule) {
        schedule.stages[0].completed = true;
        schedule.stages[0].completedAt = new Date();
        schedule.stages[0].executionId = executions[0]?._id || null;
        schedule.currentStageIndex = 1;
        schedule.runCount = 1;
        schedule.lastRunAt = new Date();
        schedule.lastExecutionId = executions[0]?._id || null;
        if (schedule.currentStageIndex >= schedule.stages.length) {
          schedule.status = "completed";
        }
        await schedule.save();
      }

      drainQueuedExecutionsOnce().catch(() => {});
    }

    await logActivity({
      userId: req.user._id,
      action: "TASK_CREATED",
      category: "task",
      entityType: "task",
      entityId: task._id,
      description: `Created task "${task.title}" across ${ownedRepos.length} repository(ies)`,
      ipAddress: req.ip,
    });

    await invalidateUserCaches(req.user._id);

    res.status(201).json({
      task: { ...task.toObject(), id: String(task._id) },
      schedule: schedule ? { ...schedule.toObject(), id: String(schedule._id) } : null,
      executions: executions.map((e) => ({ ...e.toObject(), id: String(e._id) })),
    });
  } catch (error) {
    next(error);
  }
}

export async function getTaskDetails(req, res, next) {
  try {
    const task = await Task.findOne({
      _id: req.params.id,
      userId: req.user._id,
    }).lean();
    if (!task) {
      throw new NotFoundError("Task not found");
    }

    const [taskRepositories, executions, schedule] = await Promise.all([
      TaskRepository.find({ taskId: task._id, userId: req.user._id })
        .populate(
          "repositoryId",
          "name fullName owner language visibility defaultBranch selectedBranch htmlUrl",
        )
        .lean(),
      TaskExecution.find({ taskId: task._id, userId: req.user._id })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
      task.scheduleId
        ? TaskSchedule.findOne({
            _id: task.scheduleId,
            userId: req.user._id,
          }).lean()
        : null,
    ]);

    const selectedExecutionId = req.query.executionId
      ? String(req.query.executionId)
      : executions[0]
        ? String(executions[0]._id)
        : null;

    const executionIds = executions.map((e) => e._id);
    const [changes, reviews, tests, agentRuns] = await Promise.all([
      GeneratedChange.find({ executionId: { $in: executionIds } })
        .sort({ isFinal: -1, attempt: -1 })
        .lean(),
      CodeReview.find({ executionId: { $in: executionIds } })
        .sort({ attempt: -1 })
        .lean(),
      TestResult.find({ executionId: { $in: executionIds } })
        .sort({ attempt: -1 })
        .lean(),
      AgentRun.find({ executionId: { $in: executionIds } })
        .sort({ createdAt: 1 })
        .lean(),
    ]);

    res.json({
      task: { ...task, id: String(task._id) },
      taskRepositories: taskRepositories.map((tr) => ({
        ...tr,
        id: String(tr._id),
        repository: tr.repositoryId
          ? { ...tr.repositoryId, id: String(tr.repositoryId._id) }
          : null,
      })),
      executions: executions.map((ex) => {
        const exId = String(ex._id);
        return {
          ...ex,
          id: exId,
          generatedChanges: changes.filter(
            (c) => String(c.executionId) === exId,
          ),
          latestChange:
            changes.find((c) => String(c.executionId) === exId) || null,
          codeReviews: reviews.filter((r) => String(r.executionId) === exId),
          latestReview:
            reviews.find((r) => String(r.executionId) === exId) || null,
          testResults: tests.filter((t) => String(t.executionId) === exId),
          latestTest:
            tests.find((t) => String(t.executionId) === exId) || null,
          agentRuns: agentRuns.filter((a) => String(a.executionId) === exId),
        };
      }),
      selectedExecutionId,
      schedule: schedule ? { ...schedule, id: String(schedule._id) } : null,
    });
  } catch (error) {
    next(error);
  }
}

export async function retryTask(req, res, next) {
  try {
    const task = await Task.findOne({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!task) throw new NotFoundError("Task not found");

    const spawned = await spawnTaskExecutions({
      task,
      trigger: "retry",
    });
    drainQueuedExecutionsOnce().catch(() => {});

    await logActivity({
      userId: req.user._id,
      action: "TASK_RETRIED",
      category: "task",
      entityType: "task",
      entityId: task._id,
      description: `Re-queued execution for task "${task.title}"`,
      ipAddress: req.ip,
    });

    await invalidateUserCaches(req.user._id);

    res.json({
      retried: true,
      executions: spawned.map((e) => ({ ...e.toObject(), id: String(e._id) })),
    });
  } catch (error) {
    next(error);
  }
}

export async function cancelTask(req, res, next) {
  try {
    const task = await Task.findOne({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!task) throw new NotFoundError("Task not found");

    task.status = "cancelled";
    await task.save();

    await TaskRepository.updateMany(
      { taskId: task._id, status: { $in: ["queued", "running", "scheduled"] } },
      { $set: { status: "cancelled" } },
    );

    await TaskExecution.updateMany(
      {
        taskId: task._id,
        status: {
          $in: [
            "queued",
            "analyzing",
            "generating",
            "reviewing",
            "testing",
            "fixing",
          ],
        },
      },
      { $set: { status: "cancelled", completedAt: new Date() } },
    );

    await invalidateUserCaches(req.user._id);

    res.json({ cancelled: true });
  } catch (error) {
    next(error);
  }
}

export async function approveExecutionDelivery(req, res, next) {
  try {
    const input = approveDeliverySchema.parse(req.body);
    const result = await approveAndDeliverExecution({
      userId: req.user._id,
      executionId: req.params.executionId,
      deliveryInput: input,
      ipAddress: req.ip,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function retrySingleExecution(req, res, next) {
  try {
    const prevExec = await TaskExecution.findOne({
      _id: req.params.executionId,
      userId: req.user._id,
    });
    if (!prevExec) throw new NotFoundError("Execution record not found");

    const [task, taskRepo] = await Promise.all([
      Task.findOne({ _id: prevExec.taskId, userId: req.user._id }),
      TaskRepository.findById(prevExec.taskRepositoryId),
    ]);
    if (!task || !taskRepo) throw new NotFoundError("Parent task not found");

    const newExec = await TaskExecution.create({
      taskId: task._id,
      taskRepositoryId: taskRepo._id,
      repositoryId: prevExec.repositoryId,
      userId: req.user._id,
      scheduleId: prevExec.scheduleId,
      scheduleStageIndex: prevExec.scheduleStageIndex,
      scheduleStageTitle: prevExec.scheduleStageTitle,
      effectivePrompt: prevExec.effectivePrompt || task.prompt,
      trigger: "retry",
      status: "queued",
      currentStep: "TASK_ANALYSIS",
      maxRetries: task.maxRetries ?? 2,
      baseBranch: prevExec.baseBranch,
      proposedBranch: buildProposedBranchName(task, Date.now()),
    });

    taskRepo.status = "queued";
    taskRepo.latestExecutionId = newExec._id;
    await taskRepo.save();

    task.status = "running";
    await task.save();

    drainQueuedExecutionsOnce().catch(() => {});

    res.status(201).json({
      execution: { ...newExec.toObject(), id: String(newExec._id) },
    });
  } catch (error) {
    next(error);
  }
}

const TERMINAL_STREAM_STATES = new Set([
  "awaiting_approval",
  "succeeded",
  "failed",
  "cancelled",
  "needs_human",
]);

export async function streamExecutionLogs(req, res, next) {
  try {
    const execution = await TaskExecution.findOne({
      _id: req.params.executionId,
      userId: req.user._id,
    }).lean();
    if (!execution) {
      throw new NotFoundError("Execution record not found");
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let closed = false;
    let lastLogCount = 0;
    let lastStatus = "";
    let lastStep = "";

    const sendEvent = (event, data) => {
      if (closed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const pushState = async () => {
      if (closed) return;
      const latest = await TaskExecution.findOne({
        _id: req.params.executionId,
        userId: req.user._id,
      }).lean();
      if (!latest) {
        sendEvent("end", { reason: "not_found" });
        cleanup();
        return;
      }

      if (latest.status !== lastStatus || latest.currentStep !== lastStep) {
        lastStatus = latest.status;
        lastStep = latest.currentStep;
        sendEvent("status", {
          status: latest.status,
          currentStep: latest.currentStep,
          attemptCount: latest.attemptCount,
          liveActivity: latest.liveActivity,
          tokenUsage: latest.tokenUsage,
          costPaise: latest.costPaise,
        });
      }

      const logs = latest.logs || [];
      if (logs.length > lastLogCount) {
        const delta = logs.slice(lastLogCount);
        lastLogCount = logs.length;
        sendEvent("logs", { logs: delta, total: logs.length });
      }

      if (TERMINAL_STREAM_STATES.has(latest.status)) {
        sendEvent("done", { status: latest.status });
        cleanup();
      }
    };

    const pollTimer = setInterval(() => {
      pushState().catch(() => {});
    }, 1000);

    const heartbeatTimer = setInterval(() => {
      if (!closed) res.write(": keep-alive\n\n");
    }, 15000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(pollTimer);
      clearInterval(heartbeatTimer);
      res.end();
    };

    req.on("close", cleanup);
    await pushState();
  } catch (error) {
    next(error);
  }
}
