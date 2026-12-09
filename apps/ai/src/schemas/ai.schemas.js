import { z } from "zod";
import { patchSchema } from "@autodev/contracts/patch.schema";

export const contextFileSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
  sha256: z.string().optional(),
});

export const analyzeTaskRequestSchema = z.object({
  task: z.object({
    id: z.string().optional(),
    title: z.string().min(1),
    prompt: z.string().min(1),
    constraints: z.string().optional().default(""),
  }),
  repository: z.object({
    fullName: z.string().min(1),
    language: z.string().nullable().optional(),
    defaultBranch: z.string().optional(),
    targetBranch: z.string().optional(),
    description: z.string().nullable().optional(),
  }),
  repoTree: z.array(z.string()).default([]),
  contextFiles: z.array(contextFileSchema).default([]),
  dependencies: z.record(z.string(), z.any()).optional().default({}),
  conventions: z.string().optional().default(""),
  model: z.string().optional(),
  apiKey: z.string().optional(),
});

export const analyzeTaskResponseSchema = z.object({
  summary: z.string().min(1),
  detectedStack: z.object({
    language: z.string(),
    framework: z.string(),
    packageManager: z.string().optional().default("npm"),
    testRunner: z.string().optional().default("none"),
    conventionsSummary: z.string().optional().default(""),
  }),
  subtasks: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        description: z.string(),
        targetFiles: z.array(z.string()).default([]),
      }),
    )
    .min(1),
  affectedFiles: z.array(
    z.object({
      path: z.string(),
      action: z.enum(["inspect", "modify", "create"]),
      reason: z.string(),
    }),
  ),
  implementationSteps: z.array(z.string()).min(1),
  risksAndSafeguards: z.array(z.string()).default([]),
});

export const generateCodeRequestSchema = z.object({
  runId: z.string().optional(),
  task: z.object({
    id: z.string().optional(),
    title: z.string().min(1),
    description: z.string().optional(),
    prompt: z.string().optional(),
    constraints: z.string().optional().default(""),
  }),
  implementationPlan: z.any().optional(),
  conventions: z.string().optional().default(""),
  repoTree: z.array(z.string()).default([]),
  contextFiles: z.array(contextFileSchema).default([]),
  previousPatch: z.any().nullable().optional(),
  reviewFeedback: z.any().nullable().optional(),
  errorOutput: z.string().optional().default(""),
  attempt: z.number().int().positive().default(1),
  maxTokens: z.number().int().positive().optional().default(8000),
  model: z.string().optional(),
  apiKey: z.string().optional(),
});

export const reviewCodeRequestSchema = z.object({
  task: z.object({
    title: z.string().min(1),
    prompt: z.string().min(1),
    constraints: z.string().optional().default(""),
  }),
  repositoryFullName: z.string().optional().default(""),
  conventions: z.string().optional().default(""),
  changes: z
    .array(
      z.object({
        path: z.string(),
        action: z.string(),
        originalContent: z.string().nullable().optional(),
        newContent: z.string(),
        diff: z.string(),
      }),
    )
    .min(1),
  model: z.string().optional(),
  apiKey: z.string().optional(),
});

export const reviewCodeResponseSchema = z.object({
  verdict: z.enum(["approved", "changes_requested"]),
  score: z.number().min(0).max(100),
  summary: z.string().min(1),
  unnecessaryChangesDetected: z.boolean().default(false),
  categories: z.object({
    codeQuality: z.number().min(0).max(100),
    logic: z.number().min(0).max(100),
    security: z.number().min(0).max(100),
    performance: z.number().min(0).max(100),
    conventions: z.number().min(0).max(100),
    requirementCoverage: z.number().min(0).max(100),
  }),
  issues: z
    .array(
      z.object({
        severity: z.enum(["critical", "high", "medium", "low"]),
        category: z.string(),
        file: z.string(),
        line: z.number().int().nullable().optional(),
        message: z.string(),
        suggestion: z.string().optional().default(""),
      }),
    )
    .default([]),
});

export const summarizeDeliveryRequestSchema = z.object({
  task: z.object({
    title: z.string().min(1),
    prompt: z.string().min(1),
  }),
  repositoryFullName: z.string(),
  changedFiles: z.array(
    z.object({
      path: z.string(),
      action: z.string(),
      additions: z.number().default(0),
      deletions: z.number().default(0),
    }),
  ),
  reviewSummary: z.string().optional().default(""),
  reviewScore: z.number().optional().default(100),
  testsPassed: z.boolean().default(true),
  model: z.string().optional(),
  apiKey: z.string().optional(),
});

export const summarizeDeliveryResponseSchema = z.object({
  commitMessage: z.string().min(1),
  prTitle: z.string().min(1),
  explanation: z.string().min(1),
  highlights: z.array(z.string()).default([]),
});

export const validateKeyRequestSchema = z.object({
  apiKey: z.string().optional(),
  model: z.string().optional(),
});

export const generateBacklogRequestSchema = z.object({
  description: z.string().min(10),
  repository: z.object({
    name: z.string().optional().default(""),
    fullName: z.string().min(1),
    language: z.string().nullable().optional(),
  }),
  repoTree: z.array(z.string()).default([]),
  conventions: z.string().optional().default(""),
  maxTasks: z.number().int().min(1).max(20).optional().default(6),
  model: z.string().optional(),
  apiKey: z.string().optional(),
});

export const backlogTaskItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  acceptance: z.array(z.string()).default([]),
  priority: z.number().int().min(1).max(10).default(1),
  dependsOn: z.array(z.string()).default([]),
  filesHint: z.array(z.string()).default([]),
  status: z
    .enum(["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "NEEDS_HUMAN", "BLOCKED"])
    .default("TODO"),
});

export const generateBacklogResponseSchema = z.object({
  project: z.string().min(1),
  conventions: z.string().optional().default(""),
  tasks: z.array(backlogTaskItemSchema).min(1),
});

export { patchSchema };
