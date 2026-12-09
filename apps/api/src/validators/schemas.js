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
export const projectCreateSchema = z.object({
  projectName: z.string().trim().min(1).max(120),
  repoOwner: z.string().trim().min(1).max(100),
  repoName: z.string().trim().min(1).max(100),
  githubToken: z.string().min(20).max(500).optional(),
  baseBranch: z.string().trim().min(1).max(255).optional(),
  cron: z.string().max(200).default(""),
  timezone: z.string().max(100).default("UTC"),
  installCommand: z.string().max(1000).default(""),
  lintCommand: z.string().max(1000).default(""),
  testCommand: z.string().max(1000).default(""),
  buildCommand: z.string().max(1000).default(""),
  maxFiles: z.number().int().min(1).max(100).default(10),
  maxLines: z.number().int().min(1).max(20000).default(2000),
  timeoutSec: z.number().int().min(30).max(3600).default(600),
  maxRetries: z.number().int().min(0).max(10).default(2),
  forbiddenPaths: z.array(z.string().trim().min(1).max(500)).max(200).default([]),
  autonomy: z.enum(["manual", "review", "autonomous"]).default("review"),
  model: z.string().trim().min(1).max(100).default("default"),
  isActive: z.boolean().default(true),
});
export const projectUpdateSchema = projectCreateSchema.partial().omit({ githubToken: true });
export const taskCreateSchema = taskInput;
export const taskUpdateSchema = taskInput.partial().omit({ taskId: true });
export const tasksImportSchema = z.object({ tasks: z.array(taskInput).max(1000) });
export const runCreateSchema = z.object({
  taskId: z.string().trim().min(1).max(100),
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
});
