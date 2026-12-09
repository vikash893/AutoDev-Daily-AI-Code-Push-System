import mongoose from "mongoose";

const checkResultSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    command: { type: String, default: "" },
    passed: { type: Boolean, required: true },
    exitCode: { type: Number, default: 0 },
    stdout: { type: String, default: "" },
    stderr: { type: String, default: "" },
    durationMs: { type: Number, default: 0 },
    timedOut: { type: Boolean, default: false },
  },
  { _id: false },
);

const testResultSchema = new mongoose.Schema(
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
    sandboxMode: {
      type: String,
      enum: ["docker_container", "isolated_sandbox_runner"],
      default: "isolated_sandbox_runner",
    },
    passed: { type: Boolean, required: true },
    checks: [checkResultSchema],
    summary: { type: String, default: "" },
    errorOutput: { type: String, default: "" },
    totalDurationMs: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const TestResult =
  mongoose.models.TestResult || mongoose.model("TestResult", testResultSchema);
