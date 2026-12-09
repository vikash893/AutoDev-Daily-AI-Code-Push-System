import {
  encryptSecret,
  maskSecret,
  NotFoundError,
  ValidationError,
} from "@autodev/shared";
import { getEnv } from "../config/env.js";
import {
  ActivityLog,
  ConnectedAccount,
  GitHubConnection,
  Notification,
  Repository,
  Task,
  TaskExecution,
  TaskSchedule,
  User,
} from "../models/index.js";
import { verifyUserGeminiKey } from "../services/aiClient.service.js";
import { logActivity } from "../services/audit.service.js";
import { buildUserSessionPayload } from "../services/auth.service.js";
import { cacheGetJson, cacheSetJson } from "../services/cache.service.js";
import { computeUpcomingRuns } from "../services/scheduler.service.js";
import {
  buildPaginationMeta,
  parsePaginationParams,
} from "../utils/pagination.js";
import {
  updateGeminiSettingsSchema,
  updatePreferencesSchema,
  updateProfileSchema,
} from "../validators/api.validators.js";

export async function getDashboardOverview(req, res, next) {
  try {
    const userId = req.user._id;
    const cacheKey = `dashboard:${userId}:overview`;
    const cached = await cacheGetJson(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const [
      connectedReposCount,
      selectedReposCount,
      activeTasksCount,
      awaitingApprovalCount,
      completedTasksCount,
      failedTasksCount,
      activeSchedulesCount,
      recentTasks,
      recentExecutions,
      activeSchedules,
      recentActivity,
      unreadNotifications,
      githubConnection,
    ] = await Promise.all([
      Repository.countDocuments({ userId, isConnected: true }),
      Repository.countDocuments({ userId, isSelected: true }),
      Task.countDocuments({ userId, status: { $in: ["queued", "running"] } }),
      Task.countDocuments({
        userId,
        status: { $in: ["awaiting_approval", "needs_human"] },
      }),
      Task.countDocuments({ userId, status: "completed" }),
      Task.countDocuments({ userId, status: "failed" }),
      TaskSchedule.countDocuments({ userId, status: "active" }),
      Task.find({ userId }).sort({ updatedAt: -1 }).limit(6).lean(),
      TaskExecution.find({ userId })
        .populate("taskId", "title")
        .populate("repositoryId", "name fullName")
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
      TaskSchedule.find({ userId, status: "active" })
        .populate("taskId", "title")
        .sort({ nextRunAt: 1 })
        .limit(5)
        .lean(),
      ActivityLog.find({ userId }).sort({ createdAt: -1 }).limit(10).lean(),
      Notification.countDocuments({ userId, read: false }),
      GitHubConnection.findOne({ userId }).lean(),
    ]);

    const payload = {
      stats: {
        connectedRepositories: connectedReposCount,
        selectedRepositories: selectedReposCount,
        activeTasks: activeTasksCount,
        awaitingApproval: awaitingApprovalCount,
        completedTasks: completedTasksCount,
        failedTasks: failedTasksCount,
        scheduledTasks: activeSchedulesCount,
        unreadNotifications,
      },
      githubConnected: Boolean(
        githubConnection && githubConnection.status === "connected",
      ),
      githubUsername: githubConnection?.username || "",
      recentTasks: recentTasks.map((t) => ({ ...t, id: String(t._id) })),
      recentExecutions: recentExecutions.map((ex) => ({
        id: String(ex._id),
        taskId: String(ex.taskId?._id || ex.taskId),
        taskTitle: ex.taskId?.title || "Task",
        repositoryFullName: ex.repositoryId?.fullName || "",
        status: ex.status,
        currentStep: ex.currentStep,
        trigger: ex.trigger,
        attemptCount: ex.attemptCount,
        createdAt: ex.createdAt,
        completedAt: ex.completedAt,
      })),
      upcomingSchedules: activeSchedules.map((s) => ({
        id: String(s._id),
        name: s.name,
        taskId: String(s.taskId?._id || s.taskId),
        taskTitle: s.taskId?.title || s.name,
        intervalValue: s.intervalValue,
        intervalUnit: s.intervalUnit,
        nextRunAt: s.nextRunAt,
        upcomingRuns: computeUpcomingRuns(s, 2),
      })),
      recentActivity: recentActivity.map((a) => ({ ...a, id: String(a._id) })),
    };

    await cacheSetJson(cacheKey, payload, 15);
    return res.json(payload);
  } catch (error) {
    return next(error);
  }
}

export async function updateProfile(req, res, next) {
  try {
    const input = updateProfileSchema.parse(req.body);
    const user = await User.findById(req.user._id);
    if (!user) throw new NotFoundError("User not found");

    if (input.name !== undefined) user.name = input.name;
    if (input.avatarUrl !== undefined) user.avatarUrl = input.avatarUrl;
    await user.save();

    await logActivity({
      userId: user._id,
      action: "PROFILE_UPDATED",
      category: "settings",
      description: "Updated profile information",
      ipAddress: req.ip,
    });

    const profile = await buildUserSessionPayload(user._id);
    res.json({ user: profile });
  } catch (error) {
    next(error);
  }
}

export async function updateGeminiSettings(req, res, next) {
  try {
    const env = getEnv();
    const input = updateGeminiSettingsSchema.parse(req.body);
    const user = await User.findById(req.user._id).select(
      "+encryptedGeminiApiKey",
    );
    if (!user) throw new NotFoundError("User not found");

    if (input.clearKey) {
      user.encryptedGeminiApiKey = null;
      user.geminiKeyHint = "";
    } else if (input.apiKey && input.apiKey.trim()) {
      const cleanKey = input.apiKey.trim();
      user.encryptedGeminiApiKey = encryptSecret(cleanKey, env.encryptionKey);
      user.geminiKeyHint = maskSecret(cleanKey);
    }

    await user.save();

    await logActivity({
      userId: user._id,
      action: "GEMINI_SETTINGS_UPDATED",
      category: "settings",
      description: input.clearKey
        ? "Cleared personal Gemini API key"
        : "Updated Gemini API key",
      ipAddress: req.ip,
    });

    const profile = await buildUserSessionPayload(user._id);
    res.json({ user: profile });
  } catch (error) {
    next(error);
  }
}

export async function testGeminiConnection(req, res, next) {
  try {
    const result = await verifyUserGeminiKey({
      userId: req.user._id,
      apiKey: req.body?.apiKey ? String(req.body.apiKey).trim() : undefined,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function updatePreferences(req, res, next) {
  try {
    const input = updatePreferencesSchema.parse(req.body);
    const user = await User.findById(req.user._id);
    if (!user) throw new NotFoundError("User not found");

    if (input.notificationPreferences) {
      user.notificationPreferences = {
        ...user.notificationPreferences.toObject(),
        ...input.notificationPreferences,
      };
    }
    if (input.securitySettings) {
      user.securitySettings = {
        ...user.securitySettings.toObject(),
        ...input.securitySettings,
      };
    }
    await user.save();

    await logActivity({
      userId: user._id,
      action: "PREFERENCES_UPDATED",
      category: "security",
      description: "Updated notification and security preferences",
      ipAddress: req.ip,
    });

    const profile = await buildUserSessionPayload(user._id);
    res.json({ user: profile });
  } catch (error) {
    next(error);
  }
}

export async function unlinkConnectedAccount(req, res, next) {
  try {
    const account = await ConnectedAccount.findOne({
      _id: req.params.accountId,
      userId: req.user._id,
    });
    if (!account) throw new NotFoundError("Connected account not found");

    const totalAccounts = await ConnectedAccount.countDocuments({
      userId: req.user._id,
    });
    const user = await User.findById(req.user._id).select("+passwordHash");

    if (totalAccounts <= 1 && !user?.passwordHash) {
      throw new ValidationError(
        "Cannot unlink your only sign-in method. Set a password or link another provider first.",
      );
    }

    await account.deleteOne();
    if (account.provider === "github") {
      await GitHubConnection.deleteOne({ userId: req.user._id });
    }

    const profile = await buildUserSessionPayload(req.user._id);
    res.json({ user: profile });
  } catch (error) {
    next(error);
  }
}

export async function listNotifications(req, res, next) {
  try {
    const { page, limit, skip } = parsePaginationParams(req.query, {
      defaultPage: 1,
      defaultLimit: 15,
      maxLimit: 100,
    });
    const filter = { userId: req.user._id };

    const [notifications, totalItems, unreadCount] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments({ userId: req.user._id, read: false }),
    ]);

    res.json({
      notifications: notifications.map((n) => ({ ...n, id: String(n._id) })),
      unreadCount,
      pagination: buildPaginationMeta({ page, limit, totalItems }),
    });
  } catch (error) {
    next(error);
  }
}

export async function markNotificationRead(req, res, next) {
  try {
    await Notification.updateOne(
      { _id: req.params.id, userId: req.user._id },
      { $set: { read: true, readAt: new Date() } },
    );
    res.json({ updated: true });
  } catch (error) {
    next(error);
  }
}

export async function markAllNotificationsRead(req, res, next) {
  try {
    await Notification.updateMany(
      { userId: req.user._id, read: false },
      { $set: { read: true, readAt: new Date() } },
    );
    res.json({ updated: true });
  } catch (error) {
    next(error);
  }
}

export async function listActivityLogs(req, res, next) {
  try {
    const { page, limit, skip } = parsePaginationParams(req.query, {
      defaultPage: 1,
      defaultLimit: 20,
      maxLimit: 100,
    });
    const filter = { userId: req.user._id };
    const [logs, totalItems] = await Promise.all([
      ActivityLog.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ActivityLog.countDocuments(filter),
    ]);
    res.json({
      logs: logs.map((l) => ({ ...l, id: String(l._id) })),
      pagination: buildPaginationMeta({ page, limit, totalItems }),
    });
  } catch (error) {
    next(error);
  }
}

export async function getDashboardAnalytics(req, res, next) {
  try {
    const userId = req.user._id;
    const executions = await TaskExecution.find({ userId })
      .populate("taskId", "title priority")
      .populate("repositoryId", "name fullName")
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    let succeeded = 0;
    let failed = 0;
    let awaitingApproval = 0;
    let needsHuman = 0;
    let totalTokens = 0;
    let totalCostPaise = 0;
    let totalRetries = 0;
    let durationSum = 0;
    let durationCount = 0;

    const dailyMap = new Map();
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      dailyMap.set(d, {
        date: d,
        label: d.slice(5),
        succeeded: 0,
        failed: 0,
        total: 0,
        tokens: 0,
        costPaise: 0,
      });
    }

    const repoMap = new Map();

    for (const ex of executions) {
      const st = ex.status;
      const isSuccess = st === "succeeded" || st === "awaiting_approval";
      const isFail = st === "failed" || st === "needs_human";
      if (st === "succeeded") succeeded += 1;
      if (st === "awaiting_approval") awaitingApproval += 1;
      if (st === "failed") failed += 1;
      if (st === "needs_human") needsHuman += 1;

      const tokens = ex.tokenUsage?.totalTokens || 0;
      const cost = ex.costPaise || 0;
      totalTokens += tokens;
      totalCostPaise += cost;
      totalRetries += Math.max(0, (ex.attemptCount || 1) - 1);
      if (ex.durationMs > 0) {
        durationSum += ex.durationMs;
        durationCount += 1;
      }

      const dayKey = new Date(ex.createdAt).toISOString().slice(0, 10);
      if (dailyMap.has(dayKey)) {
        const entry = dailyMap.get(dayKey);
        entry.total += 1;
        if (isSuccess) entry.succeeded += 1;
        if (isFail) entry.failed += 1;
        entry.tokens += tokens;
        entry.costPaise = Number((entry.costPaise + cost).toFixed(2));
      }

      const repoName = ex.repositoryId?.fullName || "Unknown";
      if (!repoMap.has(repoName)) {
        repoMap.set(repoName, {
          repository: repoName,
          totalRuns: 0,
          succeeded: 0,
          failed: 0,
          tokens: 0,
          costPaise: 0,
        });
      }
      const rStat = repoMap.get(repoName);
      rStat.totalRuns += 1;
      if (isSuccess) rStat.succeeded += 1;
      if (isFail) rStat.failed += 1;
      rStat.tokens += tokens;
      rStat.costPaise = Number((rStat.costPaise + cost).toFixed(2));
    }

    const completedTotal = succeeded + awaitingApproval + failed + needsHuman;
    const successRate = completedTotal
      ? Math.round(((succeeded + awaitingApproval) / completedTotal) * 100)
      : 0;

    res.json({
      summary: {
        totalRuns: executions.length,
        succeededRuns: succeeded,
        awaitingApprovalRuns: awaitingApproval,
        failedRuns: failed,
        needsHumanRuns: needsHuman,
        successRate,
        avgRetries: executions.length
          ? Number((totalRetries / executions.length).toFixed(2))
          : 0,
        avgDurationMs: durationCount
          ? Math.round(durationSum / durationCount)
          : 0,
        totalTokens,
        totalCostPaise: Number(totalCostPaise.toFixed(2)),
      },
      dailySeries: Array.from(dailyMap.values()),
      byRepository: Array.from(repoMap.values()),
      recentRuns: executions.slice(0, 40).map((ex) => ({
        id: String(ex._id),
        taskId: String(ex.taskId?._id || ex.taskId),
        taskTitle: ex.taskId?.title || "Task",
        repositoryFullName: ex.repositoryId?.fullName || "",
        status: ex.status,
        trigger: ex.trigger,
        attemptCount: ex.attemptCount || 1,
        durationMs: ex.durationMs || 0,
        totalTokens: ex.tokenUsage?.totalTokens || 0,
        costPaise: ex.costPaise || 0,
        prUrl: ex.delivery?.pullRequestUrl || "",
        prNumber: ex.delivery?.pullRequestNumber || null,
        createdAt: ex.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
}
