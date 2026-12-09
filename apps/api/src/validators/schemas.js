import { z } from "zod";
import { taskSchema } from "@autodev/contracts/task.schema";

const objectId = z.string().regex(/^[\da-f]{24}$/i, "Must be a valid ID");
const taskInput = taskSchema.pick({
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
  notes: true,
});

export const registerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128),
});
export const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});
export const githubConnectSchema = z.object({
  token: z.string().min(20).max(500),
  projectId: objectId.optional(),
});
export const aiKeySchema = z.object({
  apiKey: z.string().trim().min(10).max(500),
});
export const reviewerInviteSchema = z.object({
  email: z.string().trim().email().max(254),
});
export const projectCreateSchema = z.object({
  projectName: z.string().trim().min(1).max(120),
  repoOwner: z.string().trim().min(1).max(100),
  repoName: z.string().trim().min(1).max(100),
  conventions: z.string().max(2000).default(""),
  tasksPath: z.string().trim().min(1).max(200).default("tasks.json"),
  githubToken: z.string().min(20).max(500).optional(),
  baseBranch: z.string().trim().min(1).max(255).optional(),
  cron: z.string().max(200).default(""),
  scheduleTime: z.string().max(20).default("09:00"),
  scheduleIntervalMinutes: z.number().int().min(0).max(10080).default(0),
  timezone: z.string().max(100).default("UTC"),
  installCommand: z.string().max(1000).default(""),
  lintCommand: z.string().max(1000).default(""),
  testCommand: z.string().max(1000).default(""),
  buildCommand: z.string().max(1000).default(""),
  maxFiles: z.number().int().min(1).max(100).default(10),
  maxLines: z.number().int().min(1).max(20000).default(2000),
  timeoutSec: z.number().int().min(30).max(3600).default(600),
  maxRetries: z.number().int().min(0).max(10).default(2),
  dailyBudgetPaise: z.number().int().min(0).max(1_000_000).default(5000),
  allowStackedPRs: z.boolean().default(false),
  forbiddenPaths: z.array(z.string().trim().min(1).max(500)).max(200).default([]),
  autonomy: z
    .enum(["manual", "review", "autonomous", "PR_ONLY", "DRY_RUN", "AUTO_MERGE_IF_GREEN"])
    .default("review"),
  model: z.string().trim().min(1).max(100).default("default"),
  isActive: z.boolean().default(true),
});
export const projectUpdateSchema = projectCreateSchema.partial().omit({ githubToken: true });
export const taskCreateSchema = taskInput;
export const taskUpdateSchema = taskInput.partial().omit({ taskId: true });
export const tasksImportSchema = z.object({ tasks: z.array(taskInput).max(1000) });
export const runCreateSchema = z.object({
  taskId: z.string().trim().min(1).max(100).optional(),
  trigger: z.enum(["manual", "schedule", "retry"]).default("manual"),
});
export const objectIdSchema = z.object({ id: objectId });
export const runIdSchema = z.object({ runId: objectId });
export const taskIdSchema = z.object({ taskId: z.string().trim().min(1).max(100) });
export const adminLimitsSchema = z.object({
  maxActiveRuns: z.number().int().min(1).max(1000).optional(),
  maxProjectsPerUser: z.number().int().min(1).max(10000).optional(),
  maxTasksPerProject: z.number().int().min(1).max(100000).optional(),
});
export const killSwitchSchema = z.object({ enabled: z.boolean() });
export const taskGenerationSchema = z.object({
  prompt: z.string().trim().min(1).max(10000),
  syncToRepo: z.boolean().optional(),
  schedule: z
    .object({
      mode: z.enum(["daily", "interval", "window"]).default("daily"),
      startAt: z.string().optional(),
      endAt: z.string().optional(),
      totalDays: z.number().int().min(1).max(60).optional(),
      taskCount: z.number().int().min(1).max(30).optional(),
      dailyTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      intervalMinutes: z.number().int().min(1).max(10080).optional(),
      timezone: z.string().default("Asia/Kolkata"),
    })
    .optional(),
});
