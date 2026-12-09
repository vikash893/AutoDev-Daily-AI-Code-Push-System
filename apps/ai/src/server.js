import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();
import express from "express";
import {
  analyzeTaskRequestSchema,
  generateBacklogRequestSchema,
  generateCodeRequestSchema,
  reviewCodeRequestSchema,
  summarizeDeliveryRequestSchema,
  validateKeyRequestSchema,
} from "./schemas/ai.schemas.js";
import {
  analyzeTaskWithGemini,
  generateBacklogWithGemini,
  generateCodeWithGemini,
  reviewCodeWithGemini,
  summarizeDeliveryWithGemini,
  validateGeminiApiKey,
} from "./services/orchestrator.service.js";
import { resolveGeminiApiKey } from "./providers/gemini.provider.js";

function verifyInternalAuth(req, res, next) {
  const expectedToken =
    process.env.INTERNAL_AI_TOKEN || process.env.WORKER_SERVICE_TOKEN || "";
  if (!expectedToken) {
    return next();
  }
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : req.headers["x-internal-token"];
  if (token !== expectedToken) {
    return res.status(401).json({
      error: "UNAUTHORIZED_INTERNAL_CALL",
      message: "Valid internal service token is required",
    });
  }
  return next();
}

export function createAiApp() {
  const app = express();
  const instanceId = `ai-${process.pid}`;
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.setHeader("X-Instance-Id", instanceId);
    next();
  });
  app.use(express.json({ limit: "6mb" }));

  app.get("/health", (_request, response) => {
    response.json({
      status: "ok",
      service: "ai",
      instanceId,
      pid: process.pid,
      provider: "google-gemini",
      serverKeyConfigured: Boolean(resolveGeminiApiKey()),
    });
  });

  app.post("/api/v1/ai/validate-key", verifyInternalAuth, async (req, res, next) => {
    try {
      const input = validateKeyRequestSchema.parse(req.body || {});
      const result = await validateGeminiApiKey(input);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/v1/ai/analyze-task", verifyInternalAuth, async (req, res, next) => {
    try {
      const input = analyzeTaskRequestSchema.parse(req.body);
      const result = await analyzeTaskWithGemini(input);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  const handleGenerate = async (req, res, next) => {
    try {
      const input = generateCodeRequestSchema.parse(req.body);
      const result = await generateCodeWithGemini(input);
      res.json(result);
    } catch (error) {
      next(error);
    }
  };

  app.post("/api/v1/ai/generate-code", verifyInternalAuth, handleGenerate);
  app.post("/api/v1/ai/generate-patch", verifyInternalAuth, handleGenerate);

  app.post("/api/v1/ai/review-code", verifyInternalAuth, async (req, res, next) => {
    try {
      const input = reviewCodeRequestSchema.parse(req.body);
      const result = await reviewCodeWithGemini(input);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post(
    "/api/v1/ai/summarize-delivery",
    verifyInternalAuth,
    async (req, res, next) => {
      try {
        const input = summarizeDeliveryRequestSchema.parse(req.body);
        const result = await summarizeDeliveryWithGemini(input);
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/v1/ai/generate-backlog",
    verifyInternalAuth,
    async (req, res, next) => {
      try {
        const input = generateBacklogRequestSchema.parse(req.body);
        const result = await generateBacklogWithGemini(input);
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  app.use((error, _req, res, _next) => {
    if (error?.name === "ZodError") {
      return res.status(400).json({
        error: "VALIDATION_ERROR",
        message: "Invalid AI service payload",
        issues: error.issues,
      });
    }
    const status = error?.statusCode || 500;
    return res.status(status).json({
      error: error?.code || "AI_SERVICE_ERROR",
      message: error?.message || "Unexpected AI service failure",
    });
  });

  return app;
}

const app = createAiApp();
const port = Number(process.env.AI_PORT || 4001);

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  app.listen(port, () => {
    console.log(`AI service listening on port ${port}`);
  });
}

export default app;
