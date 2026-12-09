import { generateWithAnthropic } from "./anthropic.provider.js";
import { generateWithGemini } from "./gemini.provider.js";
import { generateWithMock } from "./mock.provider.js";
import { generateWithOpenAI } from "./openai.provider.js";

export function listConfiguredProviders(env = process.env) {
  const configured = [];
  if (env.OPENAI_API_KEY) configured.push("openai");
  if (env.ANTHROPIC_API_KEY) configured.push("anthropic");
  if (env.GOOGLE_AI_API_KEY) configured.push("gemini");
  if (env.AI_PROVIDER === "mock") configured.push("mock");
  return configured;
}

/**
 * Resolves the active AI provider from explicit AI_PROVIDER, model name prefix, or configured API keys.
 * Never silently falls back to mock when AI_PROVIDER !== "mock".
 */
export function resolveProvider({ model = "", env = process.env } = {}) {
  const explicit = (env.AI_PROVIDER || "").trim().toLowerCase();
  if (explicit === "mock") {
    return {
      name: "mock",
      run: ({ kind, input }) => generateWithMock({ kind, input }),
    };
  }

  const lowerModel = String(model || "").toLowerCase();
  let chosen = explicit;

  if (!chosen) {
    if (lowerModel.startsWith("gpt-") || lowerModel.startsWith("o1") || lowerModel.startsWith("o3")) {
      chosen = "openai";
    } else if (lowerModel.startsWith("claude-")) {
      chosen = "anthropic";
    } else if (lowerModel.startsWith("gemini-")) {
      chosen = "gemini";
    } else if (env.OPENAI_API_KEY) {
      chosen = "openai";
    } else if (env.ANTHROPIC_API_KEY) {
      chosen = "anthropic";
    } else if (env.GOOGLE_AI_API_KEY) {
      chosen = "gemini";
    }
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

  if (chosen === "gemini") {
    if (!env.GOOGLE_AI_API_KEY) {
      throw Object.assign(new Error("GOOGLE_AI_API_KEY is not configured"), { status: 503 });
    }
    return {
      name: "gemini",
      run: ({ system, user, maxTokens }) =>
        generateWithGemini({ system, user, model, maxTokens, apiKey: env.GOOGLE_AI_API_KEY }),
    };
  }

  throw Object.assign(
    new Error("No AI provider API key is configured (set OPENAI_API_KEY, ANTHROPIC_API_KEY, or GOOGLE_AI_API_KEY)"),
    { status: 503 },
  );
}
