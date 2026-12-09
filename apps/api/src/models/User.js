import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    passwordHash: { type: String, default: null, select: false },
    avatarUrl: { type: String, default: "" },
    role: { type: String, enum: ["developer", "admin"], default: "developer" },
    encryptedGeminiApiKey: { type: String, default: null, select: false },
    geminiKeyHint: { type: String, default: "" },
    notificationPreferences: {
      taskCompleted: { type: Boolean, default: true },
      taskFailed: { type: Boolean, default: true },
      reviewReady: { type: Boolean, default: true },
      scheduleTriggered: { type: Boolean, default: true },
      deliverySucceeded: { type: Boolean, default: true },
    },
    securitySettings: {
      requireApprovalBeforePush: { type: Boolean, default: true },
      allowDirectMainPush: { type: Boolean, default: false },
      defaultExecutionMode: {
        type: String,
        enum: ["autonomous", "review_before_push", "plan_only"],
        default: "autonomous",
      },
      maxAgentRetries: { type: Number, min: 0, max: 3, default: 2 },
    },
    passwordResetTokenHash: { type: String, default: null, select: false },
    passwordResetExpiresAt: { type: Date, default: null, select: false },
    lastLoginAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

export const User = mongoose.models.User || mongoose.model("User", userSchema);
