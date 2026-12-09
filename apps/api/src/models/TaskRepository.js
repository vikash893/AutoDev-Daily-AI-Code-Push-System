import mongoose from "mongoose";

const taskRepositorySchema = new mongoose.Schema(
  {
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Task",
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    repositoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Repository",
      required: true,
      index: true,
    },
    repoFullName: { type: String, required: true },
    baseBranch: { type: String, default: "main" },
    targetBranch: { type: String, default: "" },
    workingBranch: { type: String, default: "" },
    subtaskTitle: { type: String, default: "" },
    subtaskPrompt: { type: String, default: "" },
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
    },
    latestExecutionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TaskExecution",
      default: null,
    },
    deliveryStatus: {
      type: String,
      enum: [
        "pending",
        "ready_for_review",
        "approved",
        "pushed",
        "pr_created",
        "failed",
      ],
      default: "pending",
    },
    pullRequestUrl: { type: String, default: "" },
    pullRequestNumber: { type: Number, default: null },
    commitSha: { type: String, default: "" },
    deliveredBranch: { type: String, default: "" },
    deliveredAt: { type: Date, default: null },
  },
  { timestamps: true },
);

taskRepositorySchema.index({ taskId: 1, repositoryId: 1 }, { unique: true });

export const TaskRepository =
  mongoose.models.TaskRepository ||
  mongoose.model("TaskRepository", taskRepositorySchema);
