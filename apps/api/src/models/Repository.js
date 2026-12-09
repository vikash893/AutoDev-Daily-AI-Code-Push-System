import mongoose from "mongoose";

const repositorySchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    githubRepoId: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, trim: true },
    owner: { type: String, required: true, trim: true },
    description: { type: String, default: "" },
    language: { type: String, default: null },
    visibility: {
      type: String,
      enum: ["public", "private"],
      default: "public",
    },
    private: { type: Boolean, default: false },
    defaultBranch: { type: String, default: "main" },
    selectedBranch: { type: String, default: "main" },
    htmlUrl: { type: String, required: true },
    cloneUrl: { type: String, default: "" },
    isConnected: { type: Boolean, default: true },
    isSelected: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
    timezone: { type: String, default: "UTC" },
    schedule: {
      cron: { type: String, default: "" },
    },
    checks: {
      install: { type: String, default: "" },
      lint: { type: String, default: "" },
      test: { type: String, default: "" },
      build: { type: String, default: "" },
    },
    tasksBacklog: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    metadata: {
      stargazersCount: { type: Number, default: 0 },
      forksCount: { type: Number, default: 0 },
      openIssuesCount: { type: Number, default: 0 },
      sizeKb: { type: Number, default: 0 },
      topics: [{ type: String }],
      permissions: {
        admin: { type: Boolean, default: false },
        push: { type: Boolean, default: true },
        pull: { type: Boolean, default: true },
      },
    },
    repoUpdatedAt: { type: Date, default: null },
    lastSyncedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

repositorySchema.index({ userId: 1, githubRepoId: 1 }, { unique: true });
repositorySchema.index({ userId: 1, fullName: 1 });

export const Repository =
  mongoose.models.Repository || mongoose.model("Repository", repositorySchema);
