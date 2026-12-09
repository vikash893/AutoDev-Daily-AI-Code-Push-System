import { generateWithAnthropic } from "./anthropic.provider.js";
import { generateWithGemini } from "./gemini.provider.js";
import { generateWithMock } from "./mock.provider.js";
import { generateWithOpenAI } from "./openai.provider.js";

function getGeminiKey(env = process.env, apiKey = "") {
  return apiKey || env.GOOGLE_AI_API_KEY || env.GEMINI_API_KEY || env.AI_API_KEY || "";
}

export function listConfiguredProviders(env = process.env) {
  const configured = [];
  if (getGeminiKey(env)) configured.push("gemini");
  if (env.OPENAI_API_KEY) configured.push("openai");
  if (env.ANTHROPIC_API_KEY) configured.push("anthropic");
  if (env.AI_PROVIDER === "mock") configured.push("mock");
  return configured;
}

/**
 * Resolves the active AI provider.
 * - If a per-request Gemini `apiKey` is supplied, uses Gemini immediately.
 * - Otherwise respects `AI_PROVIDER`, model prefix, or prioritizes Gemini when configured.
 * - `mock` is used ONLY when `AI_PROVIDER=mock` and no per-request `apiKey` is supplied.
 */
export function resolveProvider({ model = "", env = process.env, apiKey = "" } = {}) {
  const lowerModel = String(model || "").toLowerCase();
  const explicit = (env.AI_PROVIDER || "").trim().toLowerCase();

  if (apiKey) {
    if (lowerModel.startsWith("gpt-") || lowerModel.startsWith("o1") || lowerModel.startsWith("o3")) {
      return {
        name: "openai",
        run: ({ system, user, maxTokens }) =>
          generateWithOpenAI({ system, user, model, maxTokens, apiKey }),
      };
    }
    if (lowerModel.startsWith("claude-")) {
      return {
        name: "anthropic",
        run: ({ system, user, maxTokens }) =>
          generateWithAnthropic({ system, user, model, maxTokens, apiKey }),
      };
    }
    return {
      name: "gemini",
      run: ({ system, user, maxTokens }) =>
        generateWithGemini({ system, user, model, maxTokens, apiKey }),
    };
  }

  if (explicit === "mock") {
    return {
      name: "mock",
      run: ({ kind, input }) => generateWithMock({ kind, input }),
    };
  }

  let chosen = explicit;
  const geminiKey = getGeminiKey(env);

  if (!chosen) {
    if (lowerModel.startsWith("gemini-")) {
      chosen = "gemini";
    } else if (lowerModel.startsWith("gpt-") || lowerModel.startsWith("o1") || lowerModel.startsWith("o3")) {
      chosen = "openai";
    } else if (lowerModel.startsWith("claude-")) {
      chosen = "anthropic";
    } else if (geminiKey) {
      chosen = "gemini";
    } else if (env.OPENAI_API_KEY) {
      chosen = "openai";
    } else if (env.ANTHROPIC_API_KEY) {
      chosen = "anthropic";
    }
  }

  if (chosen === "gemini") {
    if (!geminiKey) {
      throw Object.assign(new Error("GOOGLE_AI_API_KEY is not configured"), { status: 503 });
    }
    return {
      name: "gemini",
      run: ({ system, user, maxTokens }) =>
        generateWithGemini({ system, user, model, maxTokens, apiKey: geminiKey }),
    };
  }

  if (chosen === "openai") {
    if (!env.OPENAI_API_KEY) {
      throw Object.assign(new Error("OPENAI_API_KEY is not configured"), { status: 503 });
    }
    return {
      name: "openai",
      run: ({ system, user, maxTokens }) =>
        generateWithOpenAI({ system, user, model, maxTokens, apiKey: env.OPENAI_API_KEY }),
    };
  }

  if (chosen === "anthropic") {
    if (!env.ANTHROPIC_API_KEY) {
      throw Object.assign(new Error("ANTHROPIC_API_KEY is not configured"), { status: 503 });
    }
    return {
      name: "anthropic",
      run: ({ system, user, maxTokens }) =>
        generateWithAnthropic({ system, user, model, maxTokens, apiKey: env.ANTHROPIC_API_KEY }),
    };
  }

  throw Object.assign(
    new Error("No AI provider API key is configured (set GOOGLE_AI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY)"),
    { status: 503 },
  );
}
