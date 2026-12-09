import mongoose from "mongoose";

const githubConnectionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    githubUserId: { type: String, required: true },
    username: { type: String, required: true },
    displayName: { type: String, default: "" },
    avatarUrl: { type: String, default: "" },
    profileUrl: { type: String, default: "" },
    encryptedAccessToken: { type: String, required: true, select: false },
    tokenHint: { type: String, default: "" },
    scopes: [{ type: String }],
    authMethod: {
      type: String,
      enum: ["oauth", "pat"],
      default: "oauth",
    },
    status: {
      type: String,
      enum: ["connected", "disconnected", "expired"],
      default: "connected",
    },
    lastSyncedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const GitHubConnection =
  mongoose.models.GitHubConnection ||
  mongoose.model("GitHubConnection", githubConnectionSchema);
