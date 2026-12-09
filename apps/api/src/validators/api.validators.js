import { z } from "zod";

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
  email: z.string().trim().email("Valid email address is required"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Valid email address is required"),
  password: z.string().min(1, "Password is required").max(128),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Valid email address is required"),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, "Invalid reset token"),
  password: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .max(128),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().optional().default(""),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .max(128),
});

export const connectGitHubTokenSchema = z.object({
  accessToken: z
    .string()
    .trim()
    .min(10, "A valid GitHub Personal Access Token is required"),
});

export const updateRepositorySchema = z.object({
  isConnected: z.boolean().optional(),
  isSelected: z.boolean().optional(),
  selectedBranch: z.string().trim().min(1).max(200).optional(),
  checks: z
    .object({
      install: z.string().max(500).optional(),
      lint: z.string().max(500).optional(),
      test: z.string().max(500).optional(),
      build: z.string().max(500).optional(),
    })
    .optional(),
});

export const bulkSelectRepositoriesSchema = z.object({
  repositoryIds: z.array(z.string().min(1)).default([]),
  isSelected: z.boolean().default(true),
  replaceSelection: z.boolean().optional().default(false),
});

export const scheduleStageInputSchema = z.object({
  stepNumber: z.number().int().positive().optional(),
  title: z.string().trim().min(1).max(200),
  prompt: z.string().trim().min(1).max(10000),
});

export const createTaskSchema = z.object({
  title: z.string().trim().min(3, "Task title is required").max(240),
  prompt: z
    .string()
    .trim()
    .min(10, "Please describe the coding task in at least 10 characters")
    .max(20000),
  constraints: z.string().trim().max(6000).optional().default(""),
  repositoryIds: z
    .array(z.string().min(1))
    .min(1, "Select at least one repository"),
  repositoryConfigs: z
    .array(
      z.object({
        repositoryId: z.string().min(1),
        baseBranch: z.string().trim().optional(),
        targetBranch: z.string().trim().optional(),
        subtaskTitle: z.string().trim().max(240).optional(),
        subtaskPrompt: z.string().trim().max(15000).optional(),
      }),
    )
    .optional()
    .default([]),
  targetBranch: z.string().trim().max(200).optional().default(""),
  createNewBranch: z.boolean().optional().default(true),
  executionMode: z
    .enum(["autonomous", "review_before_push", "plan_only"])
    .optional()
    .default("autonomous"),
  priority: z
    .enum(["low", "medium", "high", "critical"])
    .optional()
    .default("medium"),
  maxRetries: z.number().int().min(0).max(3).optional().default(2),
  expectedCompletionDate: z.string().nullable().optional(),
  fileHints: z.array(z.string().trim()).optional().default([]),
  runImmediately: z.boolean().optional().default(true),
  schedule: z
    .object({
      enabled: z.boolean().default(false),
      name: z.string().trim().max(200).optional(),
      scheduleType: z.enum(["interval", "roadmap"]).optional().default("interval"),
      intervalValue: z.number().int().min(1).max(365).default(1),
      intervalUnit: z.enum(["minutes", "hours", "days"]).default("days"),
      startDate: z.string().optional(),
      endDate: z.string().nullable().optional(),
      repeatLimit: z.number().int().positive().nullable().optional(),
      timezone: z.string().optional().default("UTC"),
      stages: z.array(scheduleStageInputSchema).optional().default([]),
    })
    .optional(),
});

export const approveDeliverySchema = z.object({
  mode: z.enum(["draft_pr", "pr", "branch_push"]).default("draft_pr"),
  targetBranch: z.string().trim().min(1).max(200),
  baseBranch: z.string().trim().max(200).optional(),
  commitMessage: z.string().trim().max(500).optional(),
  prTitle: z.string().trim().max(300).optional(),
  allowMainPush: z.boolean().optional().default(false),
});

export const createScheduleSchema = z.object({
  taskId: z.string().min(1, "Task ID is required"),
  name: z.string().trim().min(2).max(200),
  scheduleType: z.enum(["interval", "roadmap"]).optional().default("interval"),
  intervalValue: z.number().int().min(1).max(365),
  intervalUnit: z.enum(["minutes", "hours", "days"]),
  startDate: z.string().optional(),
  endDate: z.string().nullable().optional(),
  repeatLimit: z.number().int().positive().nullable().optional(),
  timezone: z.string().optional().default("UTC"),
  stages: z.array(scheduleStageInputSchema).optional().default([]),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  avatarUrl: z.string().trim().max(1000).optional(),
});

export const updateGeminiSettingsSchema = z.object({
  apiKey: z.string().trim().optional(),
  clearKey: z.boolean().optional().default(false),
});

export const updatePreferencesSchema = z.object({
  notificationPreferences: z
    .object({
      taskCompleted: z.boolean().optional(),
      taskFailed: z.boolean().optional(),
      reviewReady: z.boolean().optional(),
      scheduleTriggered: z.boolean().optional(),
      deliverySucceeded: z.boolean().optional(),
    })
    .optional(),
  securitySettings: z
    .object({
      requireApprovalBeforePush: z.boolean().optional(),
      allowDirectMainPush: z.boolean().optional(),
      defaultExecutionMode: z
        .enum(["autonomous", "review_before_push", "plan_only"])
        .optional(),
      maxAgentRetries: z.number().int().min(0).max(3).optional(),
    })
    .optional(),
});
