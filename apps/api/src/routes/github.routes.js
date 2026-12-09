import { Router } from "express";
import { authenticate } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { githubConnectSchema } from "../validators/schemas.js";
import { asyncHandler } from "../utils/async-handler.js";
import { branches, connect, repositories } from "../controllers/github.controller.js";

export const githubRoutes = Router();
githubRoutes.use(authenticate);
githubRoutes.post("/connect", validate(githubConnectSchema), asyncHandler(connect));
githubRoutes.get("/repos", asyncHandler(repositories));
githubRoutes.get("/repos/:owner/:repo/branches", asyncHandler(branches));
