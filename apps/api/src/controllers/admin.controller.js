import { z } from "zod";
import { NotFoundError } from "@autodev/shared";
import {
  getPlatformConfig,
  Repository,
  Task,
  TaskExecution,
  TaskSchedule,
  User,
} from "../models/index.js";
import { logActivity } from "../services/audit.service.js";
import { invalidateUserCaches } from "../services/cache.service.js";

const updateLimitsSchema = z.object({
  maxConcurrentRuns: z.coerce.number().int().min(1).max(20).optional(),
  maxFilesPerRun: z.coerce.number().int().min(1).max(100).optional(),
  maxLinesPerRun: z.coerce.number().int().min(50).max(20000).optional(),
  maxRetriesAllowed: z.coerce.number().int().min(0).max(3).optional(),
  dailyBudgetPaise: z.coerce.number().int().min(100).max(1000000).optional(),
  inRatePaisePer1k: z.coerce.number().min(0).max(1000).optional(),
  outRatePaisePer1k: z.coerce.number().min(0).max(1000).optional(),
  forbiddenPaths: z.array(z.string().trim().min(1)).max(50).optional(),
});

export async function getAdminOverview(_req, res, next) {
  try {
    const [
      config,
      usersCount,
      repos,
      recentExecutions,
      queuedCount,
      runningCount,
      activeSchedulesCount,
      totalTasksCount,
    ] = await Promise.all([
      getPlatformConfig(),
      User.countDocuments(),
      Repository.find()
        .populate("userId", "name email")
        .sort({ updatedAt: -1 })
        .limit(50)
        .lean(),
      TaskExecution.find()
        .populate("taskId", "title")
        .populate("repositoryId", "fullName")
        .populate("userId", "name email")
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
      TaskExecution.countDocuments({ status: "queued" }),
      TaskExecution.countDocuments({
        status: {
          $in: ["analyzing", "generating", "reviewing", "testing", "fixing", "delivering"],
        },
      }),
      TaskSchedule.countDocuments({ status: "active" }),
      Task.countDocuments(),
    ]);

    res.json({
      config,
      stats: {
        usersCount,
        repositoriesCount: repos.length,
        totalTasksCount,
        queuedCount,
        runningCount,
        activeSchedulesCount,
      },
      repositories: repos.map((r) => ({
        id: String(r._id),
        fullName: r.fullName,
        visibility: r.visibility,
        language: r.language,
        active: r.active,
        isConnected: r.isConnected,
        ownerName: r.userId?.name || "",
        ownerEmail: r.userId?.email || "",
        updatedAt: r.updatedAt,
      })),
      recentExecutions: recentExecutions.map((ex) => ({
        id: String(ex._id),
        taskId: String(ex.taskId?._id || ex.taskId),
        taskTitle: ex.taskId?.title || "Task",
        repositoryFullName: ex.repositoryId?.fullName || "",
        userEmail: ex.userId?.email || "",
        status: ex.status,
        currentStep: ex.currentStep,
        attemptCount: ex.attemptCount,
        tokenUsage: ex.tokenUsage,
        costPaise: ex.costPaise || 0,
        durationMs: ex.durationMs || 0,
        createdAt: ex.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
}

export async function updateAdminLimits(req, res, next) {
  try {
    const input = updateLimitsSchema.parse(req.body);
    const config = await getPlatformConfig();

    Object.assign(config, input);
    await config.save();

    await logActivity({
      userId: req.user._id,
      action: "ADMIN_LIMITS_UPDATED",
      category: "security",
      description: "Updated platform-wide execution limits",
      metadata: input,
      ipAddress: req.ip,
    });

    res.json({ config });
  } catch (error) {
    next(error);
  }
}

export async function toggleGlobalKillSwitch(req, res, next) {
  try {
    const paused = Boolean(req.body?.paused);
    const reason = String(req.body?.reason || "").trim().slice(0, 300);
    const config = await getPlatformConfig();

    config.globalPaused = paused;
    config.pausedReason = paused ? reason : "";
    config.pausedAt = paused ? new Date() : null;
    await config.save();

    if (paused) {
      await TaskExecution.updateMany(
        { status: "queued" },
        {
          $set: {
            status: "cancelled",
            completedAt: new Date(),
            error: {
              code: "KILL_SWITCH_ACTIVE",
              message: reason || "Paused by platform administrator",
              step: "QUEUE",
            },
          },
        },
      );
    }

    await logActivity({
      userId: req.user._id,
      action: paused ? "ADMIN_KILL_SWITCH_ON" : "ADMIN_KILL_SWITCH_OFF",
      category: "security",
      description: paused
        ? `Activated global kill switch${reason ? `: ${reason}` : ""}`
        : "Deactivated global kill switch",
      ipAddress: req.ip,
    });

    res.json({ config });
  } catch (error) {
    next(error);
  }
}

export async function adminToggleRepositoryActive(req, res, next) {
  try {
    const repo = await Repository.findById(req.params.id);
    if (!repo) throw new NotFoundError("Repository not found");
    repo.active = !repo.active;
    await repo.save();
    await invalidateUserCaches(repo.userId);

    await logActivity({
      userId: req.user._id,
      action: repo.active ? "ADMIN_REPO_RESUMED" : "ADMIN_REPO_PAUSED",
      category: "security",
      entityType: "repository",
      entityId: repo._id,
      description: `${repo.active ? "Resumed" : "Paused"} repository ${repo.fullName}`,
      ipAddress: req.ip,
    });

    res.json({ repository: { ...repo.toObject(), id: String(repo._id) } });
  } catch (error) {
    next(error);
  }
}

export async function adminCancelExecution(req, res, next) {
  try {
    const exec = await TaskExecution.findById(req.params.id);
    if (!exec) throw new NotFoundError("Execution not found");

    exec.status = "cancelled";
    exec.completedAt = new Date();
    exec.error = {
      code: "ADMIN_CANCELLED",
      message: "Cancelled by platform administrator",
      step: exec.currentStep,
    };
    await exec.save();
    await invalidateUserCaches(exec.userId);

    res.json({ cancelled: true, executionId: String(exec._id) });
  } catch (error) {
    next(error);
  }
}
