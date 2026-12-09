import mongoose from "mongoose";

const taskSchema = new mongoose.Schema({
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true, index: true },
  taskId: { type: String, required: true, trim: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, required: true, trim: true, maxlength: 10000 },
  acceptance: { type: [String], default: [] },
  priority: { type: String, enum: ["low", "normal", "high", "urgent"], default: "normal" },
  dependsOn: { type: [String], default: [] },
  filesHint: { type: [String], default: [] },
  status: { type: String, enum: ["backlog", "todo", "in_progress", "in_review", "needs_human", "blocked", "done"], default: "backlog" },
  scheduledAt: { type: Date, default: null, index: true },
  dayNumber: { type: Number, min: 1 },
  branch: { type: String, default: "" },
  lastRunId: { type: String, default: "" },
  notes: { type: String, default: "" },
  attempts: { type: Number, min: 0, default: 0 },
  prNumber: { type: Number, min: 1 },
  prUrl: { type: String, default: "" },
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
taskSchema.index({ projectId: 1, taskId: 1 }, { unique: true });
taskSchema.index({ projectId: 1, status: 1, priority: -1 });

export const Task = mongoose.models.Task || mongoose.model("Task", taskSchema);
