import mongoose from "mongoose";

const changedFileSchema = new mongoose.Schema(
  {
    path: { type: String, required: true },
    action: {
      type: String,
      enum: ["create", "modify", "replace", "edit", "delete"],
      required: true,
    },
    originalContent: { type: String, default: null },
    newContent: { type: String, required: true },
    originalBlobSha: { type: String, default: "" },
    originalSha256: { type: String, default: "" },
    diff: { type: String, default: "" },
    additions: { type: Number, default: 0 },
    deletions: { type: Number, default: 0 },
  },
  { _id: false },
);

const generatedChangeSchema = new mongoose.Schema(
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
    isFinal: { type: Boolean, default: false },
    summary: { type: String, default: "" },
    operations: { type: mongoose.Schema.Types.Mixed, default: [] },
    files: [changedFileSchema],
    totalAdditions: { type: Number, default: 0 },
    totalDeletions: { type: Number, default: 0 },
    secretScanPassed: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const GeneratedChange =
  mongoose.models.GeneratedChange ||
  mongoose.model("GeneratedChange", generatedChangeSchema);
