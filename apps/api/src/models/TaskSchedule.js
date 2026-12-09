import mongoose from "mongoose";

const scheduleStageSchema = new mongoose.Schema(
  {
    stepNumber: { type: Number, required: true },
    title: { type: String, required: true, trim: true },
    prompt: { type: String, required: true, trim: true },
    completed: { type: Boolean, default: false },
    completedAt: { type: Date, default: null },
    executionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TaskExecution",
      default: null,
    },
  },
  { _id: false },
);

const taskScheduleSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Task",
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    status: {
      type: String,
      enum: ["active", "paused", "cancelled", "completed"],
      default: "active",
      index: true,
    },
    scheduleType: {
      type: String,
      enum: ["interval", "roadmap"],
      default: "interval",
    },
    intervalValue: { type: Number, required: true, min: 1, max: 365 },
    intervalUnit: {
      type: String,
      enum: ["minutes", "hours", "days"],
      required: true,
    },
    timezone: { type: String, default: "UTC" },
    startDate: { type: Date, required: true },
    endDate: { type: Date, default: null },
    repeatLimit: { type: Number, default: null },
    stages: [scheduleStageSchema],
    currentStageIndex: { type: Number, default: 0 },
    runCount: { type: Number, default: 0 },
    failureCount: { type: Number, default: 0 },
    nextRunAt: { type: Date, required: true, index: true },
    lastRunAt: { type: Date, default: null },
    lastExecutionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TaskExecution",
      default: null,
    },
    lastExecutionStatus: { type: String, default: "" },
    lockedAt: { type: Date, default: null },
    lockedBy: { type: String, default: null },
  },
  { timestamps: true },
);

taskScheduleSchema.index({ status: 1, nextRunAt: 1, lockedAt: 1 });

export const TaskSchedule =
  mongoose.models.TaskSchedule ||
  mongoose.model("TaskSchedule", taskScheduleSchema);
