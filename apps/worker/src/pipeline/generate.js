import { z } from "zod";
import { patchSchema } from "@autodev/contracts/patch.schema";
import { ErrorCodes, WorkerError } from "../errors.js";

const requestSchema = z.object({
  runId: z.string().min(1),
  task: z.record(z.string(), z.unknown()),
  conventions: z.string().default(""),
  repoTree: z.array(z.string()),
  contextFiles: z.array(
    z.object({
      path: z.string().min(1),
      content: z.string(),
      sha256: z.string().optional(),
      truncated: z.boolean().optional(),
    }),
  ),
  previousPatch: z.union([z.string(), z.record(z.string(), z.unknown()), z.null()]).default(null),
  errorOutput: z.union([z.string(), z.null()]).default(null),
  attempt: z.number().int().min(0),
  maxTokens: z.number().int().positive(),
  model: z.string().optional(),
});

const patchOperationSchema = z.object({
  action: z.enum(["create", "replace", "edit"]),
  path: z.string().min(1),
  content: z.string().optional(),
  expectedHash: z.string().optional(),
  search: z.string().optional(),
  replace: z.string().optional(),
});

const usageSchema = z
  .object({
    inputTokens: z.number().nonnegative().optional(),
    outputTokens: z.number().nonnegative().optional(),
    promptTokens: z.number().nonnegative().optional(),
    completionTokens: z.number().nonnegative().optional(),
    prompt_tokens: z.number().nonnegative().optional(),
    completion_tokens: z.number().nonnegative().optional(),
    input_tokens: z.number().nonnegative().optional(),
    output_tokens: z.number().nonnegative().optional(),
  })
  .passthrough();

const aiResponseSchema = z
  .object({
    patch: z.string().min(1).optional(),
    summary: z.string().trim().min(1).max(1000).optional(),
    operations: z.array(patchOperationSchema).min(1).optional(),
    usage: usageSchema.nullable().optional(),
    model: z.string().optional(),
    provider: z.string().optional(),
    warnings: z.array(z.string()).optional(),
  })
  .passthrough()
  .refine((data) => Boolean(data.patch || data.operations), {
    message: "AI response must include either a 'patch' string or 'operations' array",
  });

/**
 * Validates AI patch generation response against @autodev/contracts/patch.schema
 * and structured operation extensions.
 */
export function validateAiPatchResponse(rawResponse) {
  const data = rawResponse?.data && typeof rawResponse.data === "object" && !rawResponse.patch && !rawResponse.operations
    ? rawResponse.data
    : rawResponse;

  // Validate against shared @autodev/contracts/patch.schema when { operations, summary } shape is returned
  if (data && typeof data === "object" && Array.isArray(data.operations) && typeof data.summary === "string") {
    const sharedCheck = patchSchema.safeParse({ operations: data.operations, summary: data.summary });
    if (!sharedCheck.success) {
      throw new WorkerError(
        ErrorCodes.INVALID_PATCH,
        `AI response failed @autodev/contracts patchSchema validation: ${sharedCheck.error.message}`,
        { retryable: false, details: { issues: sharedCheck.error.issues } },
      );
    }
  }

  const parsed = aiResponseSchema.safeParse(data);
  if (!parsed.success) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Invalid AI patch response schema: ${parsed.error.message}`, {
      retryable: false,
      details: { issues: parsed.error.issues },
    });
  }

  return {
    patch: parsed.data.patch ?? JSON.stringify({ operations: parsed.data.operations }),
    summary: parsed.data.summary ?? "AI generated patch",
    operations: parsed.data.operations ?? null,
    usage: parsed.data.usage ?? null,
    model: parsed.data.model ?? null,
    provider: parsed.data.provider ?? null,
    warnings: parsed.data.warnings ?? [],
  };
}

/**
 * Calls POST /api/v1/internal/ai/generate-patch on BACKEND_URL via backendClient.
 * Never implements provider-specific OpenAI/Anthropic/Gemini calls inside worker.
 *
 * @param {object} params
 * @param {object} params.backendClient
 * @param {string} params.runId
 * @param {object} params.task
 * @param {string} params.conventions
 * @param {string[]} params.repoTree
 * @param {Array<{ path: string, content: string, truncated?: boolean }>} params.contextFiles
 * @param {string | object | null} [params.previousPatch=null]
 * @param {string | null} [params.errorOutput=null]
 * @param {number} [params.attempt=0]
 * @param {number} [params.maxTokens=8000]
 * @param {object} [params.logger]
 */
export async function generatePatch({
  backendClient,
  runId,
  task,
  conventions,
  repoTree,
  contextFiles,
  previousPatch = null,
  errorOutput = null,
  attempt = 0,
  maxTokens = 8000,
  model,
  logger,
}) {
  if (!backendClient) {
    throw new WorkerError(ErrorCodes.AI_API_ERROR, "BackendClient is required to generate AI patches");
  }

  const payloadCheck = requestSchema.safeParse({
    runId,
    task,
    conventions,
    repoTree,
    contextFiles,
    previousPatch,
    errorOutput,
    attempt,
    maxTokens,
    ...(model ? { model } : {}),
  });

  if (!payloadCheck.success) {
    throw new WorkerError(ErrorCodes.VALIDATION_ERROR, `Invalid AI generate-patch request payload: ${payloadCheck.error.message}`, {
      retryable: false,
      details: { issues: payloadCheck.error.issues },
    });
  }

  logger?.info("Requesting patch from AI service", {
    runId,
    attempt,
    contextFileCount: contextFiles.length,
    maxTokens,
    hasPreviousPatch: Boolean(previousPatch),
    hasErrorOutput: Boolean(errorOutput),
  });

  const rawResponse = await backendClient.generatePatch(payloadCheck.data);
  const validated = validateAiPatchResponse(rawResponse);

  logger?.info("Received validated patch from AI service", {
    runId,
    attempt,
    summary: validated.summary,
    model: validated.model,
    hasUsage: Boolean(validated.usage),
  });

  return validated;
}
