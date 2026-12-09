import { Router } from "express";
import {
  changePassword,
  forgotPassword,
  getProviders,
  githubOAuthCallback,
  googleOAuthCallback,
  login,
  logout,
  me,
  register,
  resetPassword,
  startGitHubOAuth,
  startGoogleOAuth,
} from "../controllers/auth.controller.js";
import { optionalAuth, requireAuth } from "../middleware/auth.middleware.js";
import { authRateLimiter } from "../middleware/rateLimit.middleware.js";

const router = Router();

router.get("/providers", getProviders);
router.post("/register", authRateLimiter, register);
router.post("/login", authRateLimiter, login);
router.post("/logout", logout);
router.get("/me", requireAuth, me);

router.post("/forgot-password", authRateLimiter, forgotPassword);
router.post("/reset-password", authRateLimiter, resetPassword);
router.post("/change-password", requireAuth, changePassword);

router.get("/github/start", optionalAuth, startGitHubOAuth);
router.get("/github/callback", githubOAuthCallback);

router.get("/google/start", optionalAuth, startGoogleOAuth);
router.get("/google/callback", googleOAuthCallback);

export default router;
