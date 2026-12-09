import mongoose from "mongoose";

const lockSchema = new mongoose.Schema({
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true },
  runId: { type: mongoose.Schema.Types.ObjectId, ref: "Run", required: true },
  lockedAt: { type: Date, default: Date.now, required: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
lockSchema.index({ projectId: 1 }, { unique: true });
lockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Lock = mongoose.models.Lock || mongoose.model("Lock", lockSchema);
