import mongoose from "mongoose";

const agentRunSchema = new mongoose.Schema(
  {
    executionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TaskExecution",
      required: true,
      index: true,
    },
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Task",
      required: true,
    },
    repositoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Repository",
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    agentRole: {
      type: String,
      enum: ["analyzer", "coder", "reviewer", "fixer", "summarizer"],
      required: true,
    },
    attempt: { type: Number, default: 1 },
    model: { type: String, default: "" },
    status: {
      type: String,
      enum: ["running", "succeeded", "failed"],
      default: "running",
    },
    summary: { type: String, default: "" },
    tokenUsage: {
      promptTokens: { type: Number, default: 0 },
      completionTokens: { type: Number, default: 0 },
      totalTokens: { type: Number, default: 0 },
    },
    latencyMs: { type: Number, default: 0 },
    errorMessage: { type: String, default: "" },
  },
  { timestamps: true },
);

export const AgentRun =
  mongoose.models.AgentRun || mongoose.model("AgentRun", agentRunSchema);
