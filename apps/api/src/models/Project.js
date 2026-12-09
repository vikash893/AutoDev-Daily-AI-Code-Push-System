import mongoose from "mongoose";

const projectSchema = new mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  projectName: { type: String, required: true, trim: true, maxlength: 120 },
  repoOwner: { type: String, required: true, trim: true },
  repoName: { type: String, required: true, trim: true },
  encryptedGithubToken: { type: String, select: false },
  baseBranch: { type: String, default: "main", trim: true },
  cron: { type: String, default: "" },
  timezone: { type: String, default: "UTC" },
  installCommand: { type: String, default: "" },
  lintCommand: { type: String, default: "" },
  testCommand: { type: String, default: "" },
  buildCommand: { type: String, default: "" },
  maxFiles: { type: Number, min: 1, max: 100, default: 10 },
  maxLines: { type: Number, min: 1, max: 20000, default: 2000 },
  timeoutSec: { type: Number, min: 30, max: 3600, default: 600 },
  maxRetries: { type: Number, min: 0, max: 10, default: 2 },
  forbiddenPaths: { type: [String], default: [] },
  autonomy: { type: String, enum: ["manual", "review", "autonomous"], default: "review" },
  model: { type: String, default: "default" },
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
