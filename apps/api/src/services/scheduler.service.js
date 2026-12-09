import { randomUUID } from "node:crypto";
import { NotFoundError, ValidationError } from "@autodev/shared";
import { getPlatformConfig, Task, TaskExecution, TaskSchedule } from "../models/index.js";
import {
   drainQueuedExecutionsOnce,
  spawnTaskExecutions,
} from "./agentRunner.service.js";
import { createNotification, logActivity } from "./audit.service.js";
import { acquireDistributedLock } from "./cache.service.js";

const SCHEDULER_INSTANCE_ID = `scheduler-${randomUUID().slice(0, 8)}`;

export function computeNextRunDate(fromDate, intervalValue, intervalUnit) {
  const base = new Date(fromDate);
  const value = Number(intervalValue);
  if (!Number.isFinite(value) || value <= 0) {
    throw new ValidationError("Schedule interval value must be positive");
  }

  const multipliers = {
    minutes: 60 * 1000,
    hours: 60 * 60 * 1000,
    days: 24 * 60 * 60 * 1000,
  };
  const ms = multipliers[intervalUnit];
  if (!ms) {
    throw new ValidationError(`Unsupported interval unit: ${intervalUnit}`);
  }
  return new Date(base.getTime() + value * ms);
}

export function computeUpcomingRuns(schedule, count = 5) {
  if (schedule.status !== "active") return [];
  const upcoming = [];
  let cursor = new Date(schedule.nextRunAt || Date.now());
  const maxStages =
    schedule.scheduleType === "roadmap" && schedule.stages?.length
      ? schedule.stages.length - (schedule.currentStageIndex || 0)
      : Infinity;
  const remainingRepeats = schedule.repeatLimit
    ? Math.max(0, schedule.repeatLimit - (schedule.runCount || 0))
    : Infinity;
  const limit = Math.min(count, maxStages, remainingRepeats);

  for (let i = 0; i < limit; i += 1) {
    if (schedule.endDate && cursor > new Date(schedule.endDate)) break;
    const stageIdx = (schedule.currentStageIndex || 0) + i;
    const stage =
      schedule.scheduleType === "roadmap" ? schedule.stages?.[stageIdx] : null;
    upcoming.push({
      scheduledAt: cursor.toISOString(),
      stageTitle: stage ? `Stage ${stage.stepNumber}: ${stage.title}` : null,
    });
    cursor = computeNextRunDate(
      cursor,
      schedule.intervalValue,
      schedule.intervalUnit,
    );
  }
  return upcoming;
}

export async function createPersistentSchedule({ userId, input, ipAddress = "" }) {
  const task = await Task.findOne({ _id: input.taskId, userId });
  if (!task) {
    throw new NotFoundError("Task not found for scheduling");
  }

  const now = new Date();
  const parsedStart = input.startDate ? new Date(input.startDate) : now;
  const startDate = Number.isNaN(parsedStart.getTime()) ? now : parsedStart;
  const nextRunAt =
    startDate > now
      ? startDate
      : computeNextRunDate(now, input.intervalValue, input.intervalUnit);

  const normalizedStages = (input.stages || []).map((stage, idx) => ({
    stepNumber: stage.stepNumber || idx + 1,
    title: stage.title,
    prompt: stage.prompt,
    completed: false,
  }));

  const scheduleType =
    normalizedStages.length > 0 ? "roadmap" : input.scheduleType || "interval";

  const schedule = await TaskSchedule.create({
    userId,
    taskId: task._id,
    name: input.name || `${task.title} Schedule`,
    status: "active",
    scheduleType,
    intervalValue: input.intervalValue,
    intervalUnit: input.intervalUnit,
    timezone: input.timezone || "UTC",
    startDate,
    endDate: input.endDate ? new Date(input.endDate) : null,
    repeatLimit:
      scheduleType === "roadmap" && normalizedStages.length
        ? normalizedStages.length
        : input.repeatLimit || null,
    stages: normalizedStages,
    currentStageIndex: 0,
    nextRunAt,
  });

  task.scheduleId = schedule._id;
  if (task.status === "queued" && startDate > now) {
    task.status = "scheduled";
  }
  await task.save();

  await logActivity({
    userId,
    action: "SCHEDULE_CREATED",
    category: "schedule",
    entityType: "schedule",
    entityId: schedule._id,
    description: `Scheduled "${schedule.name}" every ${schedule.intervalValue} ${schedule.intervalUnit}`,
    ipAddress,
  });

  return schedule;
}

export async function executeScheduleTick(scheduleDoc, trigger = "schedule") {
  const task = await Task.findById(scheduleDoc.taskId);
  if (!task) {
    scheduleDoc.status = "cancelled";
    scheduleDoc.lockedAt = null;
    scheduleDoc.lockedBy = null;
    await scheduleDoc.save();
    return null;
  }

  // Prevent overlapping duplicate execution if an execution for this schedule is still active
  const activeRun = await TaskExecution.findOne({
    scheduleId: scheduleDoc._id,
    status: {
      $in: ["queued", "analyzing", "generating", "reviewing", "testing", "fixing"],
    },
  }).lean();

  if (activeRun) {
    scheduleDoc.nextRunAt = computeNextRunDate(
      new Date(),
      scheduleDoc.intervalValue,
      scheduleDoc.intervalUnit,
    );
    scheduleDoc.lockedAt = null;
    scheduleDoc.lockedBy = null;
    await scheduleDoc.save();
    return null;
  }

  let stageIndex = null;
  let stageTitle = "";
  let effectivePrompt = task.prompt;

  if (
    scheduleDoc.scheduleType === "roadmap" &&
    Array.isArray(scheduleDoc.stages) &&
    scheduleDoc.stages.length > 0
  ) {
    const idx = scheduleDoc.currentStageIndex || 0;
    const stage = scheduleDoc.stages[idx];
    if (!stage) {
      scheduleDoc.status = "completed";
      scheduleDoc.lockedAt = null;
      scheduleDoc.lockedBy = null;
      await scheduleDoc.save();
      return null;
    }
    stageIndex = idx;
    stageTitle = `Day/Stage ${stage.stepNumber}: ${stage.title}`;
    effectivePrompt = `${task.prompt}\n\n--- CURRENT SCHEDULED STAGE (${stageTitle}) ---\n${stage.prompt}`;
  }

  const spawned = await spawnTaskExecutions({
    task,
    trigger,
    scheduleId: scheduleDoc._id,
    scheduleStageIndex: stageIndex,
    scheduleStageTitle: stageTitle,
    effectivePromptOverride: effectivePrompt,
  });

  const primaryExec = spawned[0] || null;
  const now = new Date();
  scheduleDoc.runCount = (scheduleDoc.runCount || 0) + 1;
  scheduleDoc.lastRunAt = now;
  scheduleDoc.lastExecutionId = primaryExec?._id || null;
  scheduleDoc.lastExecutionStatus = "queued";

  if (stageIndex !== null && scheduleDoc.stages[stageIndex]) {
    scheduleDoc.stages[stageIndex].completed = true;
    scheduleDoc.stages[stageIndex].completedAt = now;
    scheduleDoc.stages[stageIndex].executionId = primaryExec?._id || null;
    scheduleDoc.currentStageIndex = stageIndex + 1;
  }

  const reachedRepeatLimit =
    scheduleDoc.repeatLimit && scheduleDoc.runCount >= scheduleDoc.repeatLimit;
  const completedAllStages =
    scheduleDoc.scheduleType === "roadmap" &&
    scheduleDoc.stages.length > 0 &&
    scheduleDoc.currentStageIndex >= scheduleDoc.stages.length;

  const nextCandidate = computeNextRunDate(
    now,
    scheduleDoc.intervalValue,
    scheduleDoc.intervalUnit,
  );
  const pastEndDate =
    scheduleDoc.endDate && nextCandidate > new Date(scheduleDoc.endDate);

  if (reachedRepeatLimit || completedAllStages || pastEndDate) {
    scheduleDoc.status = "completed";
  } else {
    scheduleDoc.nextRunAt = nextCandidate;
  }

  scheduleDoc.lockedAt = null;
  scheduleDoc.lockedBy = null;
  await scheduleDoc.save();

  await createNotification({
    userId: scheduleDoc.userId,
    type: "schedule_triggered",
    title: `Scheduled run started: ${scheduleDoc.name}`,
    message: stageTitle
      ? `Executing ${stageTitle} — changes will be prepared for review.`
      : `Scheduled execution #${scheduleDoc.runCount} queued for review.`,
    link: `/tasks/${task._id}`,
  });

  await logActivity({
    userId: scheduleDoc.userId,
    action: "SCHEDULE_TRIGGERED",
    category: "schedule",
    entityType: "schedule",
    entityId: scheduleDoc._id,
    description: `Triggered scheduled execution #${scheduleDoc.runCount} for "${scheduleDoc.name}"`,
  });

  // Immediately kick background execution queue
  drainQueuedExecutionsOnce().catch(() => {});

  return spawned;
}

export async function pollDueSchedulesOnce() {
  const platformConfig = await getPlatformConfig().catch(() => null);
  if (platformConfig?.globalPaused) return;

  const distLock = await acquireDistributedLock("scheduler-poll-tick", 8000);
  if (!distLock) return;

  const now = new Date();
  const staleLock = new Date(now.getTime() - 5 * 60 * 1000);

  try {
    for (let i = 0; i < 5; i += 1) {
      const dueSchedule = await TaskSchedule.findOneAndUpdate(
        {
          status: "active",
          nextRunAt: { $lte: now },
          $or: [{ lockedAt: null }, { lockedAt: { $lt: staleLock } }],
        },
        {
          $set: {
            lockedAt: now,
            lockedBy: SCHEDULER_INSTANCE_ID,
          },
        },
        { sort: { nextRunAt: 1 }, returnDocument: "after" },
      );

      if (!dueSchedule) break;

      try {
        await executeScheduleTick(dueSchedule, "schedule");
      } catch (error) {
        dueSchedule.failureCount = (dueSchedule.failureCount || 0) + 1;
        dueSchedule.lastExecutionStatus = "failed";
        dueSchedule.nextRunAt = computeNextRunDate(
          now,
          dueSchedule.intervalValue,
          dueSchedule.intervalUnit,
        );
        dueSchedule.lockedAt = null;
        dueSchedule.lockedBy = null;
        await dueSchedule.save().catch(() => {});
        console.error("[Scheduler] Failed schedule tick:", error.message);
      }
    }
  } finally {
    await distLock.release();
  }
}

let schedulerTimer = null;

export function startPersistentScheduler({ pollMs = 10000 } = {}) {
  if (schedulerTimer) return () => stopPersistentScheduler();
  schedulerTimer = setInterval(() => {
    pollDueSchedulesOnce().catch((err) => {
      console.error("[Scheduler] Poll error:", err.message);
    });
  }, pollMs);
  schedulerTimer.unref?.();
  return () => stopPersistentScheduler();
}

export function stopPersistentScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
