import mongoose from "mongoose";

const runSchema = new mongoose.Schema({
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true, index: true },
  taskId: { type: String, required: true, index: true },
  trigger: { type: String, enum: ["manual", "schedule", "retry"], default: "manual" },
  status: { type: String, enum: ["queued", "running", "succeeded", "failed", "needs_human", "cancelled"], default: "queued", index: true },
  startedAt: Date,
  completedAt: Date,
  duration: { type: Number, min: 0 },
  attempts: { type: Number, min: 0, default: 0 },
  retriesUsed: { type: Number, min: 0, default: 0 },
  costPaise: { type: Number, min: 0, default: 0 },
  branchName: { type: String, default: "" },
  commitSha: { type: String, default: "" },
  prNumber: { type: Number, min: 1 },
  prUrl: { type: String, default: "" },
  errorMessage: { type: String, default: "" },
  diff: { type: String, default: "" },
  diffStats: {
    files: { type: Number, min: 0, default: 0 },
    additions: { type: Number, min: 0, default: 0 },
    deletions: { type: Number, min: 0, default: 0 },
  },
  steps: {
    type: [
      {
        name: String,
        status: String,
        startedAt: Date,
        durationMs: Number,
        message: String,
      },
    ],
    default: [],
  },
  tokens: {
    in: { type: Number, min: 0, default: 0 },
    out: { type: Number, min: 0, default: 0 },
  },
  contextFiles: { type: [String], default: [] },
  warnings: { type: [String], default: [] },
  checkOutputs: { type: [mongoose.Schema.Types.Mixed], default: [] },
}, {
  timestamps: true,
  toJSON: {
    transform(_document, value) {
      value.id = String(value._id);
      delete value._id;
      delete value.__v;
      return value;
    },
  },
});
runSchema.index({ projectId: 1, createdAt: -1 });

export const Run = mongoose.models.Run || mongoose.model("Run", runSchema);
