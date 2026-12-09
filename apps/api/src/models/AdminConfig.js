import mongoose from "mongoose";

const adminConfigSchema = new mongoose.Schema({
  key: { type: String, unique: true, required: true },
  maxActiveRuns: { type: Number, min: 1, default: 25 },
  maxProjectsPerUser: { type: Number, min: 1, default: 25 },
  maxTasksPerProject: { type: Number, min: 1, default: 1000 },
  killSwitch: { type: Boolean, default: false },
}, { timestamps: true });

export const AdminConfig = mongoose.models.AdminConfig || mongoose.model("AdminConfig", adminConfigSchema);
