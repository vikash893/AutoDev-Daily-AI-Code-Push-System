import { timingSafeEqual } from "node:crypto";
import express from "express";
import { listConfiguredProviders } from "./providers/index.js";
import { generateTaskBacklog } from "./services/backlog.service.js";
import { generateCodePatch } from "./services/patch.service.js";

function verifySecret(provided, expected) {
  if (!expected) return true;
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function authenticateService(request, response, next) {
  const expected = process.env.AI_SERVICE_TOKEN || "";
  if (!expected) {
    next();
    return;
  }
  const authHeader = request.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerSecret = request.get("x-internal-secret") || "";

  if (!verifySecret(bearer || headerSecret, expected)) {
    response.status(401).json({ error: { message: "Unauthorized AI service request" } });
    return;
  }
  next();
}

export function createAiApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_request, response) => {
    response.json({
      status: "ok",
      service: "ai",
      providers: listConfiguredProviders(),
    });
  });

  app.post("/api/v1/tasks/generate", authenticateService, async (request, response, next) => {
    try {
      const result = await generateTaskBacklog(request.body);
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/v1/internal/ai/generate-patch", authenticateService, async (request, response, next) => {
    try {
      const result = await generateCodePatch(request.body);
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.use((error, _request, response, _next) => {
    const isZod = error?.name === "ZodError";
    const status = isZod ? 400 : Number(error?.status) || 500;
    const message = status >= 500 && status !== 503 ? "AI service internal error" : error?.message || "Bad request";
    response.status(status).json({
      error: {
        message,
        ...(isZod ? { details: error.issues } : {}),
      },
    });
  });

  return app;
}

const app = createAiApp();
export default app;
