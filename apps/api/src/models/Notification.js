import mongoose from "mongoose";

const notificationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project" },
  runId: { type: mongoose.Schema.Types.ObjectId, ref: "Run" },
  type: {
    type: String,
    enum: ["pr_opened", "needs_human", "run_failed", "token_revoked", "pr_merged"],
    required: true,
  },
  title: { type: String, required: true, maxlength: 200 },
  message: { type: String, required: true, maxlength: 1000 },
  prUrl: { type: String, default: "" },
  read: { type: Boolean, default: false, index: true },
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

notificationSchema.index({ userId: 1, createdAt: -1 });

export const Notification = mongoose.models.Notification || mongoose.model("Notification", notificationSchema);
