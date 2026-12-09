import { z } from "zod";
import { patchSchema } from "@autodev/contracts/patch.schema";
import { taskSchema } from "@autodev/contracts/task.schema";

export const scheduleSpecSchema = z.object({
  mode: z.enum(["daily", "interval", "window"]).default("daily"),
  startAt: z.string().optional(),
  endAt: z.string().optional(),
  totalDays: z.number().int().min(1).max(60).optional(),
  taskCount: z.number().int().min(1).max(30).optional(),
  dailyTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  intervalMinutes: z.number().int().min(1).max(10080).optional(),
  timezone: z.string().default("Asia/Kolkata"),
});

export const generateBacklogRequestSchema = z.object({
  prompt: z.string().trim().min(1).max(10000),
  project: z
    .object({
      projectName: z.string().optional(),
      repoOwner: z.string().optional(),
      repoName: z.string().optional(),
      baseBranch: z.string().optional(),
      conventions: z.string().optional(),
    })
    .passthrough()
    .optional(),
  schedule: scheduleSpecSchema.optional(),
  model: z.string().trim().optional(),
  apiKey: z.string().optional(),
});

export const generateBacklogResponseSchema = z.object({
  tasks: z
    .array(
      taskSchema.pick({
        taskId: true,
        title: true,
        description: true,
        acceptance: true,
        priority: true,
        dependsOn: true,
        filesHint: true,
        status: true,
        scheduledAt: true,
        dayNumber: true,
      }),
    )
    .min(1)
    .max(50),
});

export const generatePatchRequestSchema = z.object({
  runId: z.string().min(1),
  task: z.record(z.string(), z.unknown()),
  conventions: z.string().default(""),
  repoTree: z.array(z.string()).default([]),
  contextFiles: z
    .array(
      z.object({
        path: z.string().min(1),
        content: z.string(),
        sha256: z.string().optional(),
        truncated: z.boolean().optional(),
      }),
    )
    .default([]),
  previousPatch: z.union([z.string(), z.record(z.string(), z.unknown()), z.null()]).default(null),
  errorOutput: z.union([z.string(), z.null()]).default(null),
  attempt: z.number().int().min(0).default(0),
  maxTokens: z.number().int().positive().max(200_000).default(8000),
  model: z.string().optional(),
  apiKey: z.string().optional(),
});

export { patchSchema, taskSchema };
