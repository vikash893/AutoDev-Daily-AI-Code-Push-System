import mongoose from "mongoose";

const executionLogSchema = new mongoose.Schema(
  {
    step: { type: String, required: true },
    level: {
      type: String,
      enum: ["info", "warn", "error", "success"],
      default: "info",
    },
    message: { type: String, required: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false },
);

const taskExecutionSchema = new mongoose.Schema(
  {
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Task",
      required: true,
      index: true,
    },
    taskRepositoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TaskRepository",
      required: true,
      index: true,
    },
    repositoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Repository",
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    scheduleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TaskSchedule",
      default: null,
      index: true,
    },
    scheduleStageIndex: { type: Number, default: null },
    scheduleStageTitle: { type: String, default: "" },
    effectivePrompt: { type: String, default: "" },
    trigger: {
      type: String,
      enum: ["manual", "schedule", "retry", "worker"],
      default: "manual",
    },
    status: {
      type: String,
      enum: [
        "queued",
        "analyzing",
        "generating",
        "reviewing",
        "testing",
        "fixing",
        "awaiting_approval",
        "approved",
        "delivering",
        "succeeded",
        "failed",
        "cancelled",
        "needs_human",
      ],
      default: "queued",
      index: true,
    },
    currentStep: {
      type: String,
      default: "TASK_ANALYSIS",
    },
    liveActivity: {
      headline: { type: String, default: "Queued for autonomous execution..." },
      detail: { type: String, default: "" },
      activeRole: { type: String, default: "queue" },
      activeFiles: [{ type: String }],
      updatedAt: { type: Date, default: Date.now },
    },
    attemptCount: { type: Number, default: 0 },
    maxRetries: { type: Number, default: 2 },
    baseBranch: { type: String, default: "main" },
    proposedBranch: { type: String, default: "" },
    baseCommitSha: { type: String, default: "" },
    implementationPlan: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    finalSummary: {
      commitMessage: { type: String, default: "" },
      prTitle: { type: String, default: "" },
      explanation: { type: String, default: "" },
      highlights: [{ type: String }],
    },
    logs: [executionLogSchema],
    error: {
      code: { type: String, default: "" },
      message: { type: String, default: "" },
      step: { type: String, default: "" },
    },
    delivery: {
      approved: { type: Boolean, default: false },
      approvedAt: { type: Date, default: null },
      mode: {
        type: String,
        enum: ["draft_pr", "pr", "branch_push", "none"],
        default: "none",
      },
      targetBranch: { type: String, default: "" },
      baseBranch: { type: String, default: "" },
      commitSha: { type: String, default: "" },
      commitUrl: { type: String, default: "" },
      pullRequestUrl: { type: String, default: "" },
      pullRequestNumber: { type: Number, default: null },
      deliveredAt: { type: Date, default: null },
    },
    lockedAt: { type: Date, default: null },
    lockedBy: { type: String, default: null },
    tokenUsage: {
      promptTokens: { type: Number, default: 0 },
      completionTokens: { type: Number, default: 0 },
      totalTokens: { type: Number, default: 0 },
    },
    costPaise: { type: Number, default: 0 },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    durationMs: { type: Number, default: 0 },
  },
  { timestamps: true },
);

taskExecutionSchema.index({ status: 1, lockedAt: 1, createdAt: 1 });
taskExecutionSchema.index({ userId: 1, createdAt: -1 });

export const TaskExecution =
  mongoose.models.TaskExecution ||
  mongoose.model("TaskExecution", taskExecutionSchema);
