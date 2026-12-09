import mongoose from "mongoose";

const projectSchema = new mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  reviewers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  projectName: { type: String, required: true, trim: true, maxlength: 120 },
  repoOwner: { type: String, required: true, trim: true },
  repoName: { type: String, required: true, trim: true },
  conventions: { type: String, default: "" },
  tasksPath: { type: String, default: "tasks.json" },
  encryptedGithubToken: { type: String, select: false },
  baseBranch: { type: String, default: "main", trim: true },
  cron: { type: String, default: "" },
  scheduleTime: { type: String, default: "09:00" },
  scheduleIntervalMinutes: { type: Number, min: 0, default: 0 },
  timezone: { type: String, default: "UTC" },
  installCommand: { type: String, default: "" },
  lintCommand: { type: String, default: "" },
  testCommand: { type: String, default: "" },
  buildCommand: { type: String, default: "" },
  maxFiles: { type: Number, min: 1, max: 100, default: 10 },
  maxLines: { type: Number, min: 1, max: 20000, default: 2000 },
  timeoutSec: { type: Number, min: 30, max: 3600, default: 600 },
  maxRetries: { type: Number, min: 0, max: 10, default: 2 },
  dailyBudgetPaise: { type: Number, min: 0, default: 5000 },
  allowStackedPRs: { type: Boolean, default: false },
  forbiddenPaths: { type: [String], default: [] },
  autonomy: {
    type: String,
    enum: ["manual", "review", "autonomous", "PR_ONLY", "DRY_RUN", "AUTO_MERGE_IF_GREEN"],
    default: "review",
  },
  model: { type: String, default: "default" },
  nextRunAt: Date,
  isActive: { type: Boolean, default: true },
}, {
  timestamps: true,
  toJSON: {
    transform(_document, value) {
      delete value.encryptedGithubToken;
      value.id = String(value._id);
      delete value._id;
      delete value.__v;
      return value;
    },
  },
});
projectSchema.index({ ownerId: 1, repoOwner: 1, repoName: 1 }, { unique: true });

export const Project = mongoose.models.Project || mongoose.model("Project", projectSchema);
