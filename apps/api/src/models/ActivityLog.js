import mongoose from "mongoose";

const activityLogSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    action: { type: String, required: true },
    category: {
      type: String,
      enum: [
        "auth",
        "github",
        "repository",
        "task",
        "agent",
        "review",
        "test",
        "schedule",
        "delivery",
        "settings",
        "security",
      ],
      default: "task",
    },
    entityType: { type: String, default: "" },
    entityId: { type: String, default: "" },
    description: { type: String, required: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: "" },
  },
  { timestamps: true },
);

activityLogSchema.index({ userId: 1, createdAt: -1 });

export const ActivityLog =
  mongoose.models.ActivityLog ||
  mongoose.model("ActivityLog", activityLogSchema);
