import mongoose from "mongoose";

const reviewIssueSchema = new mongoose.Schema(
  {
    severity: {
      type: String,
      enum: ["critical", "high", "medium", "low"],
      required: true,
    },
    category: { type: String, default: "quality" },
    file: { type: String, default: "" },
    line: { type: Number, default: null },
    message: { type: String, required: true },
    suggestion: { type: String, default: "" },
  },
  { _id: false },
);

const codeReviewSchema = new mongoose.Schema(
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
    attempt: { type: Number, default: 1 },
    verdict: {
      type: String,
      enum: ["approved", "changes_requested", "rejected"],
      required: true,
    },
    score: { type: Number, min: 0, max: 100, default: 0 },
    summary: { type: String, default: "" },
    unnecessaryChangesDetected: { type: Boolean, default: false },
    categories: {
      codeQuality: { type: Number, default: 0 },
      logic: { type: Number, default: 0 },
      security: { type: Number, default: 0 },
      performance: { type: Number, default: 0 },
      conventions: { type: Number, default: 0 },
      requirementCoverage: { type: Number, default: 0 },
    },
    issues: [reviewIssueSchema],
  },
  { timestamps: true },
);

export const CodeReview =
  mongoose.models.CodeReview || mongoose.model("CodeReview", codeReviewSchema);
