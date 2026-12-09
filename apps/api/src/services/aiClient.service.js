import { AppError, decryptSecret } from "@autodev/shared";
import { getEnv } from "../config/env.js";
import { AgentRun, User } from "../models/index.js";
import { ServiceLoadBalancer } from "./loadBalancer.service.js";

const aiLoadBalancer = new ServiceLoadBalancer(getEnv().aiServiceUrls);
let lastConfiguredTargets = "";

function syncLoadBalancerTargets() {
  const env = getEnv();
  const explicitUrls = process.env.AI_SERVICE_URLS
    ? process.env.AI_SERVICE_URLS.split(",")
        .map((u) => u.trim())
        .filter(Boolean)
    : env.aiServiceUrls;
  const signature = explicitUrls.join(",");
  if (signature !== lastConfiguredTargets) {
    lastConfiguredTargets = signature;
    aiLoadBalancer.setTargets(explicitUrls);
  }
}

export function getAiPoolStats() {
  syncLoadBalancerTargets();
  return aiLoadBalancer.getStats();
}

async function resolveUserGeminiConfig(userId) {
  if (!userId) return { apiKey: undefined };
  const env = getEnv();
  const user = await User.findById(userId)
    .select("+encryptedGeminiApiKey")
    .lean();
  if (!user) return { apiKey: undefined };

  let apiKey;
  if (user.encryptedGeminiApiKey) {
    apiKey = decryptSecret(user.encryptedGeminiApiKey, env.encryptionKey);
  }
  return {
    apiKey: apiKey || undefined,
  };
}

async function sendToUpstreamNode(nodeUrl, endpointPath, body, timeoutMs) {
  const env = getEnv();
  const url = `${nodeUrl}${endpointPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(env.internalAiToken
          ? { Authorization: `Bearer ${env.internalAiToken}` }
          : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const text = await response.text();
    let payload = {};
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { message: text };
      }
    }

    if (!response.ok) {
      throw new AppError(
        payload.message || `AI service request failed (${response.status})`,
        response.status >= 400 && response.status < 500 ? response.status : 502,
        payload.error || "AI_ORCHESTRATION_ERROR",
      );
    }

    return payload;
  } finally {
    clearTimeout(timer);
  }
}

async function callAiService(endpointPath, body, timeoutMs = 120000) {
  syncLoadBalancerTargets();
  const candidates = aiLoadBalancer.getOrderedCandidates();
  let lastError = null;

  for (const node of candidates) {
    aiLoadBalancer.recordStart(node);
    const startedAt = Date.now();
    try {
      const payload = await sendToUpstreamNode(
        node.url,
        endpointPath,
        body,
        timeoutMs,
      );
      aiLoadBalancer.recordSuccess(node, Date.now() - startedAt);
      return payload;
    } catch (error) {
      aiLoadBalancer.recordFailure(node, error.message);
      lastError = error;

      // Never failover on client validation/auth errors (4xx); only failover on 5xx / network / timeout
      if (
        error instanceof AppError &&
        error.statusCode >= 400 &&
        error.statusCode < 500
      ) {
        throw error;
      }
    }
  }

  if (lastError?.name === "AbortError") {
    throw new AppError("Gemini AI request timed out", 504, "AI_TIMEOUT");
  }
  if (lastError instanceof AppError) throw lastError;
  throw new AppError(
    `Cannot reach any AI service instance (${candidates.map((c) => c.url).join(", ")}): ${lastError?.message || "Connection failed"}`,
    502,
    "AI_SERVICE_UNREACHABLE",
  );
}

export async function runTrackedAgentCall({
  executionId,
  taskId,
  repositoryId,
  userId,
  agentRole,
  attempt = 1,
  endpointPath,
  payload,
}) {
  const userConfig = await resolveUserGeminiConfig(userId);
  const agentRun = executionId
    ? await AgentRun.create({
        executionId,
        taskId,
        repositoryId,
        userId,
        agentRole,
        attempt,
        model: "gemini-auto",
        status: "running",
      })
    : null;

  try {
    const result = await callAiService(endpointPath, {
      ...payload,
      apiKey: payload.apiKey || userConfig.apiKey,
    });

    if (agentRun) {
      agentRun.status = "succeeded";
      agentRun.model = result.meta?.model || agentRun.model;
      agentRun.latencyMs = result.meta?.latencyMs || 0;
      agentRun.tokenUsage = result.meta?.tokenUsage || {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
      };
      agentRun.summary =
        result.plan?.summary ||
        result.patch?.summary ||
        result.review?.summary ||
        result.summary?.explanation ||
        "Completed";
      await agentRun.save();
    }

    return result;
  } catch (error) {
    if (agentRun) {
      agentRun.status = "failed";
      agentRun.errorMessage = error.message;
      await agentRun.save();
    }
    throw error;
  }
}

export async function verifyUserGeminiKey({ userId, apiKey }) {
  const userConfig = userId ? await resolveUserGeminiConfig(userId) : {};
  return callAiService("/api/v1/ai/validate-key", {
    apiKey: apiKey || userConfig.apiKey,
  });
}

export async function generateBacklogWithAi({ userId, payload }) {
  const userConfig = userId ? await resolveUserGeminiConfig(userId) : {};
  return callAiService("/api/v1/ai/generate-backlog", {
    ...payload,
    apiKey: payload.apiKey || userConfig.apiKey,
  });
}
