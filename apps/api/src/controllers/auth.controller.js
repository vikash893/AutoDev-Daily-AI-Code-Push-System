import { getEnv } from "../config/env.js";
import {
  buildUserSessionPayload,
  changeUserPassword,
  confirmPasswordReset,
  createGitHubOAuthUrl,
  createGoogleOAuthUrl,
  getOAuthProvidersStatus,
  handleGitHubOAuthCallback,
  handleGoogleOAuthCallback,
  loginWithEmail,
  registerWithEmail,
  requestPasswordReset,
} from "../services/auth.service.js";
import { syncUserRepositories } from "../services/github.service.js";
import { clearSessionCookie, setSessionCookie } from "../utils/cookies.js";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from "../validators/api.validators.js";

export async function getProviders(_req, res) {
  res.json({ providers: getOAuthProvidersStatus() });
}

export async function register(req, res, next) {
  try {
    const env = getEnv();
    const input = registerSchema.parse(req.body);
    const result = await registerWithEmail({
      ...input,
      ipAddress: req.ip,
    });
    setSessionCookie(res, result.token, env.nodeEnv === "production");
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}

export async function login(req, res, next) {
  try {
    const env = getEnv();
    const input = loginSchema.parse(req.body);
    const result = await loginWithEmail({
      ...input,
      ipAddress: req.ip,
    });
    setSessionCookie(res, result.token, env.nodeEnv === "production");
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function logout(_req, res) {
  const env = getEnv();
  clearSessionCookie(res, env.nodeEnv === "production");
  res.json({ loggedOut: true });
}

export async function me(req, res, next) {
  try {
    const profile = await buildUserSessionPayload(req.user._id);
    res.json({ user: profile });
  } catch (error) {
    next(error);
  }
}

export async function forgotPassword(req, res, next) {
  try {
    const input = forgotPasswordSchema.parse(req.body);
    const result = await requestPasswordReset({
      email: input.email,
      ipAddress: req.ip,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function resetPassword(req, res, next) {
  try {
    const env = getEnv();
    const input = resetPasswordSchema.parse(req.body);
    const result = await confirmPasswordReset({
      ...input,
      ipAddress: req.ip,
    });
    setSessionCookie(res, result.token, env.nodeEnv === "production");
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function changePassword(req, res, next) {
  try {
    const input = changePasswordSchema.parse(req.body);
    const profile = await changeUserPassword({
      userId: req.user._id,
      currentPassword: input.currentPassword,
      newPassword: input.newPassword,
      ipAddress: req.ip,
    });
    res.json({ user: profile });
  } catch (error) {
    next(error);
  }
}

export async function startGitHubOAuth(req, res, next) {
  try {
    const mode = req.query.mode === "link" && req.user ? "link" : "login";
    const redirectTo = String(req.query.redirect || "/dashboard");
    const authUrl = createGitHubOAuthUrl({
      mode,
      linkUserId: mode === "link" ? String(req.user._id) : null,
      redirectTo,
    });
    if (req.query.format === "json") {
      return res.json({ url: authUrl });
    }
    return res.redirect(authUrl);
  } catch (error) {
    if (req.query.format === "json") {
      return next(error);
    }
    const env = getEnv();
    return res.redirect(
      `${env.frontendUrl}/login?error=${encodeURIComponent(error.message)}`,
    );
  }
}

export async function githubOAuthCallback(req, res) {
  const env = getEnv();
  try {
    if (req.query.error) {
      throw new Error(
        String(req.query.error_description || req.query.error),
      );
    }
    const code = String(req.query.code || "");
    const state = String(req.query.state || "");
    const result = await handleGitHubOAuthCallback({
      code,
      state,
      ipAddress: req.ip,
    });
    setSessionCookie(res, result.token, env.nodeEnv === "production");
    // Background sync repositories after OAuth
    syncUserRepositories(result.userId).catch(() => {});

    const callbackUrl = new URL(`${env.frontendUrl}/auth/callback`);
    callbackUrl.searchParams.set("token", result.token);
    callbackUrl.searchParams.set("redirect", result.redirectTo);
    return res.redirect(callbackUrl.toString());
  } catch (error) {
    return res.redirect(
      `${env.frontendUrl}/login?error=${encodeURIComponent(error.message)}`,
    );
  }
}

export async function startGoogleOAuth(req, res, next) {
  try {
    const mode = req.query.mode === "link" && req.user ? "link" : "login";
    const redirectTo = String(req.query.redirect || "/dashboard");
    const authUrl = createGoogleOAuthUrl({
      mode,
      linkUserId: mode === "link" ? String(req.user._id) : null,
      redirectTo,
    });
    if (req.query.format === "json") {
      return res.json({ url: authUrl });
    }
    return res.redirect(authUrl);
  } catch (error) {
    if (req.query.format === "json") {
      return next(error);
    }
    const env = getEnv();
    return res.redirect(
      `${env.frontendUrl}/login?error=${encodeURIComponent(error.message)}`,
    );
  }
}

export async function googleOAuthCallback(req, res) {
  const env = getEnv();
  try {
    if (req.query.error) {
      throw new Error(
        String(req.query.error_description || req.query.error),
      );
    }
    const code = String(req.query.code || "");
    const state = String(req.query.state || "");
    const result = await handleGoogleOAuthCallback({
      code,
      state,
      ipAddress: req.ip,
    });
    setSessionCookie(res, result.token, env.nodeEnv === "production");

    const callbackUrl = new URL(`${env.frontendUrl}/auth/callback`);
    callbackUrl.searchParams.set("token", result.token);
    callbackUrl.searchParams.set("redirect", result.redirectTo);
    return res.redirect(callbackUrl.toString());
  } catch (error) {
    return res.redirect(
      `${env.frontendUrl}/login?error=${encodeURIComponent(error.message)}`,
    );
  }
}
