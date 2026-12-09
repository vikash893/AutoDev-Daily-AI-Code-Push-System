import { createHash } from "node:crypto";
import { GoogleGenerativeAI } from "@google/generative-ai";
import IORedis from "ioredis";
import { extractJsonObject } from "../utils/jsonParser.js";

const STATIC_FALLBACK_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-2.5-pro",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-2.0-flash-lite",
  "gemini-1.5-flash-8b",
  "gemini-pro",
];

const EXCLUDED_MODEL_PATTERNS =
  /(?:embedding|aqa|imagen|veo|tts|audio|live|robotics|computer-use|deep-research|vision-only|bisect)/i;

// 10-minute in-memory + optional Redis shared cache of discovered models per hashed API key
const discoveredModelsCache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;
let aiRedisClient = null;

function getAiRedis() {
  if (
    String(process.env.REDIS_ENABLED || "true").toLowerCase() === "false" ||
    !process.env.REDIS_URL
  ) {
    return null;
  }
  if (!aiRedisClient) {
    aiRedisClient = new IORedis(process.env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 1500,
      retryStrategy: () => null,
    });
    aiRedisClient.on("error", () => {});
  }
  return aiRedisClient;
}

export function resolveGeminiApiKey(overrideKey) {
  const candidate =
    overrideKey ||
    process.env.GOOGLE_AI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    "";
  return String(candidate).trim();
}

function keyFingerprint(apiKey) {
  return createHash("sha256").update(apiKey).digest("hex");
}

function scoreGeminiModel(modelId) {
  const lower = modelId.toLowerCase();
  let score = 0;

  // Prefer higher numeric major.minor versions (e.g., 3.0 > 2.5 > 2.0 > 1.5 > 1.0)
  const verMatch = lower.match(/gemini-(\d+)(?:\.(\d+))?/);
  if (verMatch) {
    const major = Number(verMatch[1]) || 0;
    const minor = Number(verMatch[2]) || 0;
    score += major * 1000 + minor * 100;
  } else if (lower.includes("latest")) {
    score += 1800;
  }

  // Prefer balanced flash/pro models for coding workflows
  if (lower.includes("flash") && !lower.includes("lite") && !lower.includes("8b")) {
    score += 180;
  } else if (lower.includes("pro")) {
    score += 140;
  } else if (lower.includes("lite") || lower.includes("8b")) {
    score += 60;
  }

  // Prefer general stable releases over experimental/preview/dated snapshots
  if (/(?:exp|experimental|thinking)/i.test(lower)) score -= 220;
  if (/preview/i.test(lower)) score -= 90;
  if (/-\d{3,4}$/.test(lower)) score -= 40;

  return score;
}

export function rankGeminiModels(rawModels = []) {
  const candidates = [];
  const seen = new Set();

  for (const item of rawModels) {
    const rawName = typeof item === "string" ? item : item?.name;
    if (!rawName) continue;

    if (typeof item === "object" && Array.isArray(item.supportedGenerationMethods)) {
      if (!item.supportedGenerationMethods.includes("generateContent")) {
        continue;
      }
    }

    const id = String(rawName).replace(/^models\//i, "").trim();
    if (!id.toLowerCase().includes("gemini")) continue;
    if (EXCLUDED_MODEL_PATTERNS.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    candidates.push(id);
  }

  return candidates.sort((a, b) => scoreGeminiModel(b) - scoreGeminiModel(a));
}

export async function discoverModelsForApiKey(apiKey, fetchImpl = fetch) {
  const cacheKey = keyFingerprint(apiKey);
  const cached = discoveredModelsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.models;
  }

  const redis = getAiRedis();
  if (redis) {
    try {
      if (redis.status === "wait") await redis.connect();
      if (redis.status === "ready") {
        const raw = await redis.get(`autodev:gemini:models:${cacheKey}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          discoveredModelsCache.set(cacheKey, {
            models: parsed,
            expiresAt: Date.now() + CACHE_TTL_MS,
          });
          return parsed;
        }
      }
    } catch {
      // Non-fatal Redis miss
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`;
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      if (
        res.status === 400 &&
        (text.includes("API_KEY_INVALID") || text.toLowerCase().includes("api key not valid"))
      ) {
        const err = new Error("Invalid Gemini API key");
        err.statusCode = 401;
        err.code = "GEMINI_API_KEY_INVALID";
        throw err;
      }
      return [];
    }

    const payload = await res.json();
    const ranked = rankGeminiModels(payload?.models || []);
    if (ranked.length) {
      discoveredModelsCache.set(cacheKey, {
        models: ranked,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
      if (redis && redis.status === "ready") {
        await redis
          .set(
            `autodev:gemini:models:${cacheKey}`,
            JSON.stringify(ranked),
            "EX",
            Math.round(CACHE_TTL_MS / 1000),
          )
          .catch(() => {});
      }
    }
    return ranked;
  } catch (err) {
    if (err.code === "GEMINI_API_KEY_INVALID") throw err;
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

function isInvalidApiKeyError(message) {
  const lower = String(message || "").toLowerCase();
  return (
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("api key expired") ||
    lower.includes("permission_denied") && lower.includes("api key")
  );
}

function isUnsupportedStructuredConfigError(message) {
  const lower = String(message || "").toLowerCase();
  return (
    lower.includes("systeminstruction") ||
    lower.includes("system_instruction") ||
    lower.includes("responsemimetype") ||
    lower.includes("response_mime_type") ||
    lower.includes("json mode is not enabled") ||
    lower.includes("developer instruction is not enabled")
  );
}

async function invokeSingleModel({
  client,
  candidateModel,
  systemInstruction,
  userPrompt,
  temperature,
  maxOutputTokens,
}) {
  try {
    const generativeModel = client.getGenerativeModel({
      model: candidateModel,
      systemInstruction,
      generationConfig: {
        temperature,
        maxOutputTokens,
        responseMimeType: "application/json",
      },
    });
    return await generativeModel.generateContent(userPrompt);
  } catch (error) {
    // Graceful compatibility fallback for older Gemini versions without systemInstruction/JSON mode
    if (!isUnsupportedStructuredConfigError(error?.message)) {
      throw error;
    }
    const fallbackModel = client.getGenerativeModel({
      model: candidateModel,
      generationConfig: {
        temperature,
        maxOutputTokens,
      },
    });
    const combinedPrompt = `${systemInstruction}\n\n${userPrompt}\n\nRespond strictly with valid JSON.`;
    return await fallbackModel.generateContent(combinedPrompt);
  }
}

export async function generateStructuredJson({
  systemInstruction,
  userPrompt,
  apiKey,
  model,
  temperature = 0.2,
  maxOutputTokens = 8192,
}) {
  const resolvedKey = resolveGeminiApiKey(apiKey);
  if (!resolvedKey) {
    const err = new Error(
      "Gemini API key is not configured. Add GOOGLE_AI_API_KEY in .env or configure your personal Gemini API key in Settings.",
    );
    err.statusCode = 400;
    err.code = "GEMINI_KEY_MISSING";
    throw err;
  }

  // Dynamically discover models accessible by this exact API key
  const discoveredModels = await discoverModelsForApiKey(resolvedKey);
  const candidateOrder = [];
  const seen = new Set();

  for (const candidate of [
    model,
    process.env.GEMINI_MODEL,
    ...discoveredModels,
    ...STATIC_FALLBACK_MODELS,
  ]) {
    if (!candidate || typeof candidate !== "string") continue;
    const clean = candidate.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    candidateOrder.push(clean);
  }

  const client = new GoogleGenerativeAI(resolvedKey);
  const startedAt = Date.now();
  let lastError = null;

  for (const candidateModel of candidateOrder) {
    try {
      const result = await invokeSingleModel({
        client,
        candidateModel,
        systemInstruction,
        userPrompt,
        temperature,
        maxOutputTokens,
      });

      const response = result.response;
      const text = response.text();
      const data = extractJsonObject(text);
      const usage = response.usageMetadata || {};

      return {
        data,
        modelUsed: candidateModel,
        discoveredCount: discoveredModels.length,
        latencyMs: Date.now() - startedAt,
        tokenUsage: {
          promptTokens: usage.promptTokenCount || 0,
          completionTokens: usage.candidatesTokenCount || 0,
          totalTokens: usage.totalTokenCount || 0,
        },
      };
    } catch (error) {
      lastError = error;
      if (isInvalidApiKeyError(error?.message)) {
        break;
      }
      // Otherwise continue trying the next available Gemini model enabled for this API key
    }
  }

  const err = new Error(
    `Gemini AI request failed: ${lastError?.message || "No compatible Gemini model responded for this API key"}`,
  );
  err.statusCode = isInvalidApiKeyError(lastError?.message) ? 401 : 502;
  err.code = "GEMINI_API_ERROR";
  throw err;
}
