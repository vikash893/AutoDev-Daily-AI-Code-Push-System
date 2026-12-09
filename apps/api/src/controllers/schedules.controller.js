import { NotFoundError, ValidationError } from "@autodev/shared";
import { Task, TaskExecution, TaskSchedule } from "../models/index.js";
import { logActivity } from "../services/audit.service.js";
import { invalidateUserCaches } from "../services/cache.service.js";
import {
  computeNextRunDate,
  computeUpcomingRuns,
  createPersistentSchedule,
  executeScheduleTick,
} from "../services/scheduler.service.js";
import {
  buildPaginationMeta,
  parsePaginationParams,
} from "../utils/pagination.js";
import { createScheduleSchema } from "../validators/api.validators.js";

export async function listSchedules(req, res, next) {
  try {
    const { page, limit, skip } = parsePaginationParams(req.query, {
      defaultPage: 1,
      defaultLimit: 10,
      maxLimit: 100,
    });

    const filter = { userId: req.user._id };
    const [schedules, totalItems] = await Promise.all([
      TaskSchedule.find(filter)
        .populate("taskId", "title prompt status repositoryCount")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      TaskSchedule.countDocuments(filter),
    ]);

    const scheduleIds = schedules.map((s) => s._id);
    const recentExecs = await TaskExecution.find({
      userId: req.user._id,
      scheduleId: { $in: scheduleIds },
    })
      .populate("repositoryId", "name fullName")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const execsBySchedule = new Map();
    for (const ex of recentExecs) {
      const key = String(ex.scheduleId);
      if (!execsBySchedule.has(key)) execsBySchedule.set(key, []);
      execsBySchedule.get(key).push({
        id: String(ex._id),
        taskId: String(ex.taskId),
        repositoryName: ex.repositoryId?.fullName || "",
        status: ex.status,
        currentStep: ex.currentStep,
        scheduleStageTitle: ex.scheduleStageTitle,
        trigger: ex.trigger,
        startedAt: ex.startedAt,
        completedAt: ex.completedAt,
        durationMs: ex.durationMs,
        error: ex.error,
        createdAt: ex.createdAt,
      });
    }

    res.json({
      schedules: schedules.map((s) => ({
        ...s,
        id: String(s._id),
        task: s.taskId
          ? { ...s.taskId, id: String(s.taskId._id) }
          : null,
        upcomingRuns: computeUpcomingRuns(s, 4),
        executions: execsBySchedule.get(String(s._id)) || [],
      })),
      pagination: buildPaginationMeta({ page, limit, totalItems }),
    });
  } catch (error) {
    next(error);
  }
}

export async function createSchedule(req, res, next) {
  try {
    const input = createScheduleSchema.parse(req.body);
    const schedule = await createPersistentSchedule({
      userId: req.user._id,
      input,
      ipAddress: req.ip,
    });
    await invalidateUserCaches(req.user._id);
    res.status(201).json({
      schedule: {
        ...schedule.toObject(),
        id: String(schedule._id),
        upcomingRuns: computeUpcomingRuns(schedule, 4),
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getScheduleDetails(req, res, next) {
  try {
    const schedule = await TaskSchedule.findOne({
      _id: req.params.id,
      userId: req.user._id,
    })
      .populate("taskId", "title prompt status")
      .lean();
    if (!schedule) throw new NotFoundError("Schedule not found");

    const executions = await TaskExecution.find({
      scheduleId: schedule._id,
      userId: req.user._id,
    })
      .populate("repositoryId", "name fullName")
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    res.json({
      schedule: {
        ...schedule,
        id: String(schedule._id),
        task: schedule.taskId
          ? { ...schedule.taskId, id: String(schedule.taskId._id) }
          : null,
        upcomingRuns: computeUpcomingRuns(schedule, 5),
      },
      executions: executions.map((ex) => ({
        ...ex,
        id: String(ex._id),
        repositoryName: ex.repositoryId?.fullName || "",
      })),
    });
  } catch (error) {
    next(error);
  }
}

export async function pauseSchedule(req, res, next) {
  try {
    const schedule = await TaskSchedule.findOne({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!schedule) throw new NotFoundError("Schedule not found");
    if (schedule.status !== "active") {
      throw new ValidationError("Only active schedules can be paused");
    }

    schedule.status = "paused";
    await schedule.save();
    await invalidateUserCaches(req.user._id);

    await logActivity({
      userId: req.user._id,
      action: "SCHEDULE_PAUSED",
      category: "schedule",
      entityType: "schedule",
      entityId: schedule._id,
      description: `Paused schedule "${schedule.name}"`,
      ipAddress: req.ip,
    });

    res.json({ schedule: { ...schedule.toObject(), id: String(schedule._id) } });
  } catch (error) {
    next(error);
  }
}

export async function resumeSchedule(req, res, next) {
  try {
    const schedule = await TaskSchedule.findOne({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!schedule) throw new NotFoundError("Schedule not found");
    if (schedule.status !== "paused") {
      throw new ValidationError("Only paused schedules can be resumed");
    }

    const now = new Date();
    schedule.status = "active";
    if (!schedule.nextRunAt || schedule.nextRunAt <= now) {
      schedule.nextRunAt = computeNextRunDate(
        now,
        schedule.intervalValue,
        schedule.intervalUnit,
      );
    }
    await schedule.save();
    await invalidateUserCaches(req.user._id);

    await logActivity({
      userId: req.user._id,
      action: "SCHEDULE_RESUMED",
      category: "schedule",
      entityType: "schedule",
      entityId: schedule._id,
      description: `Resumed schedule "${schedule.name}"`,
      ipAddress: req.ip,
    });

    res.json({
      schedule: {
        ...schedule.toObject(),
        id: String(schedule._id),
        upcomingRuns: computeUpcomingRuns(schedule, 4),
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function cancelSchedule(req, res, next) {
  try {
    const schedule = await TaskSchedule.findOne({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!schedule) throw new NotFoundError("Schedule not found");

    schedule.status = "cancelled";
    await schedule.save();
    await invalidateUserCaches(req.user._id);

    await Task.updateOne(
      { _id: schedule.taskId, status: "scheduled" },
      { $set: { status: "cancelled" } },
    );

    await logActivity({
      userId: req.user._id,
      action: "SCHEDULE_CANCELLED",
      category: "schedule",
      entityType: "schedule",
      entityId: schedule._id,
      description: `Cancelled schedule "${schedule.name}"`,
      ipAddress: req.ip,
    });

    res.json({ schedule: { ...schedule.toObject(), id: String(schedule._id) } });
  } catch (error) {
    next(error);
  }
}

export async function triggerScheduleNow(req, res, next) {
  try {
    const schedule = await TaskSchedule.findOne({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!schedule) throw new NotFoundError("Schedule not found");
    if (schedule.status === "cancelled") {
      throw new ValidationError("Cancelled schedules cannot be triggered");
    }

    const spawned = await executeScheduleTick(schedule, "manual");
    if (!spawned) {
      throw new ValidationError(
        "An execution for this schedule is already running or all stages have completed",
      );
    }

    res.json({
      triggered: true,
      executions: spawned.map((e) => ({ ...e.toObject(), id: String(e._id) })),
    });
  } catch (error) {
    next(error);
  }
}
