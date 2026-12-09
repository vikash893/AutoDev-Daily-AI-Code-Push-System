import {
  analyzeTaskResponseSchema,
  generateBacklogResponseSchema,
  patchSchema,
  reviewCodeResponseSchema,
  summarizeDeliveryResponseSchema,
} from "../schemas/ai.schemas.js";
import {
  generateStructuredJson,
  resolveGeminiApiKey,
} from "../providers/gemini.provider.js";
import {
  buildAnalyzeTaskPrompts,
  buildCodeReviewPrompts,
  buildDeliverySummaryPrompts,
  buildGenerateBacklogPrompts,
  buildGenerateCodePrompts,
} from "../prompts/agent.prompts.js";

export async function analyzeTaskWithGemini(payload) {
  const { systemInstruction, userPrompt } = buildAnalyzeTaskPrompts(payload);
  const response = await generateStructuredJson({
    systemInstruction,
    userPrompt,
    apiKey: payload.apiKey,
    model: payload.model,
    temperature: 0.2,
  });

  const parsed = analyzeTaskResponseSchema.parse(response.data);
  return {
    plan: parsed,
    meta: {
      model: response.modelUsed,
      latencyMs: response.latencyMs,
      tokenUsage: response.tokenUsage,
    },
  };
}

export async function generateCodeWithGemini(payload) {
  const { systemInstruction, userPrompt } = buildGenerateCodePrompts(payload);
  const response = await generateStructuredJson({
    systemInstruction,
    userPrompt,
    apiKey: payload.apiKey,
    model: payload.model,
    temperature: payload.attempt > 1 ? 0.15 : 0.2,
    maxOutputTokens: 16384,
  });

  const candidate = response.data?.patch ?? response.data;
  const validatedPatch = patchSchema.parse(candidate);
  return {
    patch: validatedPatch,
    meta: {
      model: response.modelUsed,
      latencyMs: response.latencyMs,
      tokenUsage: response.tokenUsage,
    },
  };
}

export async function reviewCodeWithGemini(payload) {
  const { systemInstruction, userPrompt } = buildCodeReviewPrompts(payload);
  const response = await generateStructuredJson({
    systemInstruction,
    userPrompt,
    apiKey: payload.apiKey,
    model: payload.model,
    temperature: 0.1,
  });

  const review = reviewCodeResponseSchema.parse(response.data);
  return {
    review,
    meta: {
      model: response.modelUsed,
      latencyMs: response.latencyMs,
      tokenUsage: response.tokenUsage,
    },
  };
}

export async function summarizeDeliveryWithGemini(payload) {
  const { systemInstruction, userPrompt } =
    buildDeliverySummaryPrompts(payload);
  const response = await generateStructuredJson({
    systemInstruction,
    userPrompt,
    apiKey: payload.apiKey,
    model: payload.model,
    temperature: 0.2,
    maxOutputTokens: 2048,
  });

  const summary = summarizeDeliveryResponseSchema.parse(response.data);
  return {
    summary,
    meta: {
      model: response.modelUsed,
      latencyMs: response.latencyMs,
      tokenUsage: response.tokenUsage,
    },
  };
}

export async function validateGeminiApiKey({ apiKey }) {
  const resolved = resolveGeminiApiKey(apiKey);
  if (!resolved) {
    return {
      valid: false,
      message: "No Gemini API key provided or configured on server",
    };
  }
  const response = await generateStructuredJson({
    systemInstruction: "Return valid JSON confirming connectivity.",
    userPrompt: 'Respond strictly with {"status":"ready"}',
    apiKey: resolved,
    temperature: 0,
    maxOutputTokens: 64,
  });
  return {
    valid: true,
    model: response.modelUsed,
    discoveredCount: response.discoveredCount || 0,
    latencyMs: response.latencyMs,
  };
}

export async function generateBacklogWithGemini(payload) {
  const { systemInstruction, userPrompt } = buildGenerateBacklogPrompts(payload);
  const response = await generateStructuredJson({
    systemInstruction,
    userPrompt,
    apiKey: payload.apiKey,
    model: payload.model,
    temperature: 0.25,
    maxOutputTokens: 8192,
  });

  const backlog = generateBacklogResponseSchema.parse(response.data);
  return {
    backlog,
    meta: {
      model: response.modelUsed,
      latencyMs: response.latencyMs,
      tokenUsage: response.tokenUsage,
    },
  };
}
