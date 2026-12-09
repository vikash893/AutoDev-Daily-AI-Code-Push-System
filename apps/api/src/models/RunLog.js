import mongoose from "mongoose";

const runLogSchema = new mongoose.Schema({
  runId: { type: mongoose.Schema.Types.ObjectId, ref: "Run", required: true, index: true },
  step: { type: String, required: true, maxlength: 120 },
  level: { type: String, enum: ["debug", "info", "warn", "error"], default: "info" },
  status: { type: String, default: "", maxlength: 40 },
  message: { type: String, required: true, maxlength: 10000 },
  duration: { type: Number, default: null },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
}, {
  timestamps: { createdAt: "timestamp", updatedAt: false },
  toJSON: {
    transform(_document, value) {
      value.id = String(value._id);
      delete value._id;
      delete value.__v;
      return value;
    },
  },
});
runLogSchema.index({ runId: 1, timestamp: 1 });

export const RunLog = mongoose.models.RunLog || mongoose.model("RunLog", runLogSchema);
