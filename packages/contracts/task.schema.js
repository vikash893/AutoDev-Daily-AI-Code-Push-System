import { z } from "zod";

export const taskSchema = z.object({
  id: z.string().optional(),
  projectId: z.string().optional(),
  taskId: z.string().trim().min(1).max(100).optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(10000),
  acceptance: z.array(z.string().trim().min(1).max(1000)).min(1).max(50),
  priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  dependsOn: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  filesHint: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  status: z.enum(["backlog", "todo", "in_progress", "in_review", "needs_human", "blocked", "done"]).default("backlog"),
  scheduledAt: z.string().datetime().nullable().optional(),
  dayNumber: z.number().int().min(1).optional(),
  branch: z.string().max(255).optional(),
  lastRunId: z.string().optional(),
  notes: z.string().max(2000).optional(),
  attempts: z.number().int().min(0).default(0),
  prNumber: z.number().int().positive().optional(),
  prUrl: z.union([z.literal(""), z.string().url()]).default(""),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
});
