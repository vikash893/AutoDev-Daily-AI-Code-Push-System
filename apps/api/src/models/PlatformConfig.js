import mongoose from "mongoose";

const platformConfigSchema = new mongoose.Schema(
  {
    key: { type: String, unique: true, default: "global" },
    globalPaused: { type: Boolean, default: false },
    pausedReason: { type: String, default: "" },
    pausedAt: { type: Date, default: null },
    maxConcurrentRuns: { type: Number, min: 1, max: 20, default: 2 },
    maxFilesPerRun: { type: Number, min: 1, max: 100, default: 20 },
    maxLinesPerRun: { type: Number, min: 50, max: 20000, default: 2000 },
    maxRetriesAllowed: { type: Number, min: 0, max: 3, default: 2 },
    dailyBudgetPaise: { type: Number, min: 100, max: 1000000, default: 5000 },
    inRatePaisePer1k: { type: Number, min: 0, default: 2 },
    outRatePaisePer1k: { type: Number, min: 0, default: 6 },
    forbiddenPaths: {
      type: [String],
      default: [".env", ".github/workflows/", ".git/", "node_modules/"],
    },
  },
  { timestamps: true },
);

export const PlatformConfig =
  mongoose.models.PlatformConfig ||
  mongoose.model("PlatformConfig", platformConfigSchema);

export async function getPlatformConfig() {
  let doc = await PlatformConfig.findOne({ key: "global" });
  if (!doc) {
    doc = await PlatformConfig.create({ key: "global" });
  }
  return doc;
}
