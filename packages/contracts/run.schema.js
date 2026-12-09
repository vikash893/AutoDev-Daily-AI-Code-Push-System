import { z } from "zod";

export const runSchema = z.object({
  id: z.string().optional(),
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  trigger: z.enum(["manual", "schedule", "retry"]).default("manual"),
  status: z.enum(["queued", "running", "succeeded", "failed", "needs_human", "cancelled"]),
  startedAt: z.string().datetime().optional(),
  completedAt: z.string().datetime().optional(),
  duration: z.number().min(0).optional(),
  attempts: z.number().int().min(0).default(0),
  costPaise: z.number().int().min(0).default(0),
  prUrl: z.union([z.literal(""), z.string().url()]).default(""),
  errorMessage: z.string().default(""),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
});
