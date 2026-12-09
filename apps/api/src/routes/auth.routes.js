import { Router } from "express";
import { authenticate } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { loginSchema, registerSchema } from "../validators/schemas.js";
import { asyncHandler } from "../utils/async-handler.js";
import { login, me, register } from "../controllers/auth.controller.js";

export const authRoutes = Router();

authRoutes.post("/register", validate(registerSchema), asyncHandler(register));
authRoutes.post("/login", validate(loginSchema), asyncHandler(login));
authRoutes.get("/me", authenticate, asyncHandler(me));
