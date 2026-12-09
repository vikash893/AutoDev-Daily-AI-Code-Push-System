import mongoose from "mongoose";

const taskSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 240 },
    prompt: { type: String, required: true, trim: true, maxlength: 20000 },
    constraints: { type: String, default: "", maxlength: 6000 },
    executionMode: {
      type: String,
      enum: ["autonomous", "review_before_push", "plan_only"],
      default: "autonomous",
    },
    priority: {
      type: String,
      enum: ["low", "medium", "high", "critical"],
      default: "medium",
    },
    status: {
      type: String,
      enum: [
        "queued",
        "scheduled",
        "running",
        "awaiting_approval",
        "completed",
        "failed",
        "cancelled",
        "needs_human",
      ],
      default: "queued",
      index: true,
    },
    workerStatus: {
      type: String,
      enum: ["TODO", "IN_PROGRESS", "DONE", "NEEDS_HUMAN"],
      default: "TODO",
    },
    targetBranch: { type: String, default: "" },
    createNewBranch: { type: Boolean, default: true },
    proposedBranchName: { type: String, default: "" },
    allowMainPush: { type: Boolean, default: false },
    expectedCompletionDate: { type: Date, default: null },
    fileHints: [{ type: String }],
    dependencies: [{ type: mongoose.Schema.Types.ObjectId, ref: "Task" }],
    maxRetries: { type: Number, min: 0, max: 3, default: 2 },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    scheduleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TaskSchedule",
      default: null,
    },
    repositoryCount: { type: Number, default: 1 },
  },
  { timestamps: true },
);

taskSchema.index({ userId: 1, createdAt: -1 });

export const Task = mongoose.models.Task || mongoose.model("Task", taskSchema);
