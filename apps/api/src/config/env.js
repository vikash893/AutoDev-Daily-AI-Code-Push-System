import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });
dotenv.config();

export function getEnv() {
  const apiPort = Number(process.env.API_PORT || 4000);
  const aiPort = Number(process.env.AI_PORT || 4001);
  return {
    nodeEnv: process.env.NODE_ENV || "development",
    apiPort,
    aiPort,
    mongodbUri:
      process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/autodev",
    redisUrl: process.env.REDIS_URL || "redis://127.0.0.1:6379",
    redisEnabled:
      String(process.env.REDIS_ENABLED || "true").toLowerCase() !== "false",
    frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
    backendApiUrl:
      process.env.BACKEND_API_URL || `http://localhost:${apiPort}`,
    aiServiceUrl:
      process.env.AI_SERVICE_URL || `http://localhost:${aiPort}`,
    aiServiceUrls: (
      process.env.AI_SERVICE_URLS ||
      process.env.AI_SERVICE_URL ||
      `http://localhost:${aiPort}`
    )
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean),
    clusterWorkers: process.env.CLUSTER_WORKERS || "1",
    jwtSecret:
      process.env.JWT_SECRET ||
      "autodev-dev-jwt-secret-please-replace-in-prod-2026",
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
    encryptionKey:
      process.env.ENCRYPTION_KEY ||
      process.env.JWT_SECRET ||
      "autodev-dev-encryption-key-replace-in-prod-2026",
    workerServiceToken:
      process.env.WORKER_SERVICE_TOKEN || "autodev-internal-worker-token",
    internalAiToken:
      process.env.INTERNAL_AI_TOKEN ||
      process.env.WORKER_SERVICE_TOKEN ||
      "",
    githubClientId: process.env.GITHUB_CLIENT_ID || "",
    githubClientSecret: process.env.GITHUB_CLIENT_SECRET || "",
    githubCallbackUrl:
      process.env.GITHUB_CALLBACK_URL ||
      `http://localhost:${apiPort}/api/v1/auth/github/callback`,
    googleClientId: process.env.GOOGLE_CLIENT_ID || "",
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    googleCallbackUrl:
      process.env.GOOGLE_CALLBACK_URL ||
      `http://localhost:${apiPort}/api/v1/auth/google/callback`,
    googleAiApiKey:
      process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY || "",
    defaultMaxRetries: Math.min(
      3,
      Math.max(0, Number(process.env.MAX_RETRIES ?? 2)),
    ),
    workerQueueName: process.env.WORKER_QUEUE_NAME || "autodev-runs",
    useBullMqWorker:
      String(process.env.USE_BULLMQ_WORKER || "false").toLowerCase() === "true",
    backgroundRunnerEnabled:
      String(process.env.BACKGROUND_RUNNER_ENABLED || "true").toLowerCase() !==
      "false",
  };
}
