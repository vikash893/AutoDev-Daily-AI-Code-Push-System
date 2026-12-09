import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import {
  ConflictError,
  createSignedState,
  encryptSecret,
  GITHUB_OAUTH_SCOPES,
  GOOGLE_OAUTH_SCOPES,
  maskSecret,
  NotFoundError,
  sha256Hex,
  UnauthorizedError,
  ValidationError,
  verifySignedState,
} from "@autodev/shared";
import { getEnv } from "../config/env.js";
import {
  ConnectedAccount,
  GitHubConnection,
  User,
} from "../models/index.js";
import { signAuthToken } from "../utils/jwt.js";
import { logActivity } from "./audit.service.js";

export async function buildUserSessionPayload(userId) {
  const env = getEnv();
  const user = await User.findById(userId).select("+passwordHash").lean();
  if (!user) throw new NotFoundError("User not found");

  const [accounts, githubConnection] = await Promise.all([
    ConnectedAccount.find({ userId: user._id }).lean(),
    GitHubConnection.findOne({ userId: user._id }).lean(),
  ]);

  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl || githubConnection?.avatarUrl || "",
    role: user.role,
    hasPassword: Boolean(user.passwordHash),
    gemini: {
      hasPersonalKey: Boolean(user.geminiKeyHint),
      keyHint: user.geminiKeyHint || "",
      serverKeyConfigured: Boolean(env.googleAiApiKey),
    },
    notificationPreferences: user.notificationPreferences,
    securitySettings: user.securitySettings,
    connectedAccounts: accounts.map((acc) => ({
      id: String(acc._id),
      provider: acc.provider,
      email: acc.email,
      username: acc.username,
      displayName: acc.displayName,
      avatarUrl: acc.avatarUrl,
      linkedAt: acc.linkedAt,
    })),
    githubConnection: githubConnection
      ? {
          status: githubConnection.status,
          username: githubConnection.username,
          displayName: githubConnection.displayName,
          avatarUrl: githubConnection.avatarUrl,
          profileUrl: githubConnection.profileUrl,
          tokenHint: githubConnection.tokenHint,
          scopes: githubConnection.scopes || [],
          authMethod: githubConnection.authMethod,
          lastSyncedAt: githubConnection.lastSyncedAt,
        }
      : null,
    createdAt: user.createdAt,
  };
}

export async function registerWithEmail({ name, email, password, ipAddress }) {
  const normalizedEmail = email.toLowerCase().trim();
  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    throw new ConflictError("An account with this email already exists");
  }

  const adminEmails = String(process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.toLowerCase().trim())
    .filter(Boolean);
  const role = adminEmails.includes(normalizedEmail) ? "admin" : "developer";

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({
    name: name.trim(),
    email: normalizedEmail,
    passwordHash,
    role,
  });

  await ConnectedAccount.create({
    userId: user._id,
    provider: "local",
    providerAccountId: String(user._id),
    email: normalizedEmail,
    displayName: user.name,
  });

  await logActivity({
    userId: user._id,
    action: "USER_REGISTERED",
    category: "auth",
    entityType: "user",
    entityId: user._id,
    description: "Created account with email and password",
    ipAddress,
  });

  const token = signAuthToken(user);
  const profile = await buildUserSessionPayload(user._id);
  return { token, user: profile };
}

export async function loginWithEmail({ email, password, ipAddress }) {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await User.findOne({ email: normalizedEmail }).select(
    "+passwordHash",
  );
  if (!user || !user.passwordHash) {
    throw new UnauthorizedError(
      "Invalid email or password. If you signed up with GitHub or Google, continue with that provider.",
    );
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw new UnauthorizedError("Invalid email or password");
  }

  user.lastLoginAt = new Date();
  await user.save();

  await logActivity({
    userId: user._id,
    action: "USER_LOGGED_IN",
    category: "auth",
    entityType: "user",
    entityId: user._id,
    description: "Signed in with email and password",
    ipAddress,
  });

  const token = signAuthToken(user);
  const profile = await buildUserSessionPayload(user._id);
  return { token, user: profile };
}

export async function requestPasswordReset({ email, ipAddress }) {
  const env = getEnv();
  const normalizedEmail = email.toLowerCase().trim();
  const user = await User.findOne({ email: normalizedEmail }).select(
    "+passwordResetTokenHash +passwordResetExpiresAt",
  );

  // Always return consistent response to prevent email enumeration
  if (!user) {
    return {
      sent: true,
      message:
        "If an account exists for that email, password reset instructions have been generated.",
    };
  }

  const rawToken = randomBytes(32).toString("hex");
  user.passwordResetTokenHash = sha256Hex(rawToken);
  user.passwordResetExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
  await user.save();

  await logActivity({
    userId: user._id,
    action: "PASSWORD_RESET_REQUESTED",
    category: "security",
    entityType: "user",
    entityId: user._id,
    description: "Requested a password recovery link",
    ipAddress,
  });

  const resetUrl = `${env.frontendUrl}/reset-password?token=${rawToken}`;
  return {
    sent: true,
    message:
      "Password recovery link generated. Use the recovery link within 30 minutes.",
    ...(env.nodeEnv !== "production" ? { devResetUrl: resetUrl, devToken: rawToken } : {}),
  };
}

export async function confirmPasswordReset({ token, password, ipAddress }) {
  const tokenHash = sha256Hex(token);
  const user = await User.findOne({
    passwordResetTokenHash: tokenHash,
    passwordResetExpiresAt: { $gt: new Date() },
  }).select("+passwordHash +passwordResetTokenHash +passwordResetExpiresAt");

  if (!user) {
    throw new ValidationError("Password reset token is invalid or has expired");
  }

  user.passwordHash = await bcrypt.hash(password, 12);
  user.passwordResetTokenHash = null;
  user.passwordResetExpiresAt = null;
  user.lastLoginAt = new Date();
  await user.save();

  await ConnectedAccount.findOneAndUpdate(
    { provider: "local", providerAccountId: String(user._id) },
    {
      userId: user._id,
      provider: "local",
      providerAccountId: String(user._id),
      email: user.email,
      displayName: user.name,
    },
    { upsert: true },
  );

  await logActivity({
    userId: user._id,
    action: "PASSWORD_RESET_COMPLETED",
    category: "security",
    entityType: "user",
    entityId: user._id,
    description: "Reset account password",
    ipAddress,
  });

  const jwtToken = signAuthToken(user);
  const profile = await buildUserSessionPayload(user._id);
  return { token: jwtToken, user: profile };
}

export async function changeUserPassword({
  userId,
  currentPassword,
  newPassword,
  ipAddress,
}) {
  const user = await User.findById(userId).select("+passwordHash");
  if (!user) throw new NotFoundError("User not found");

  if (user.passwordHash) {
    if (!currentPassword) {
      throw new ValidationError("Current password is required");
    }
    const matches = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!matches) {
      throw new UnauthorizedError("Current password is incorrect");
    }
  }

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  await user.save();

  await ConnectedAccount.findOneAndUpdate(
    { provider: "local", providerAccountId: String(user._id) },
    {
      userId: user._id,
      provider: "local",
      providerAccountId: String(user._id),
      email: user.email,
      displayName: user.name,
    },
    { upsert: true },
  );

  await logActivity({
    userId: user._id,
    action: "PASSWORD_CHANGED",
    category: "security",
    entityType: "user",
    entityId: user._id,
    description: "Updated account password",
    ipAddress,
  });

  return buildUserSessionPayload(user._id);
}

export function getOAuthProvidersStatus() {
  const env = getEnv();
  return {
    github: {
      configured: Boolean(env.githubClientId && env.githubClientSecret),
      scopes: GITHUB_OAUTH_SCOPES,
    },
    google: {
      configured: Boolean(env.googleClientId && env.googleClientSecret),
      scopes: GOOGLE_OAUTH_SCOPES,
    },
  };
}

export function createGitHubOAuthUrl({ mode = "login", linkUserId = null, redirectTo = "/dashboard" }) {
  const env = getEnv();
  if (!env.githubClientId || !env.githubClientSecret) {
    throw new ValidationError(
      "GitHub OAuth is not configured in .env (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET). You can still sign in with Email and connect GitHub using a Personal Access Token in Repositories or Settings.",
    );
  }
  const state = createSignedState(
    { provider: "github", mode, linkUserId, redirectTo },
    env.encryptionKey,
  );
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", env.githubClientId);
  url.searchParams.set("redirect_uri", env.githubCallbackUrl);
  url.searchParams.set("scope", GITHUB_OAUTH_SCOPES.join(" "));
  url.searchParams.set("state", state);
  return url.toString();
}

export async function handleGitHubOAuthCallback({ code, state, ipAddress }) {
  const env = getEnv();
  const statePayload = verifySignedState(state, env.encryptionKey);
  if (statePayload.provider !== "github") {
    throw new ValidationError("OAuth state provider mismatch");
  }

  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: env.githubClientId,
      client_secret: env.githubClientSecret,
      code,
      redirect_uri: env.githubCallbackUrl,
    }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new UnauthorizedError(
      tokenData.error_description || "Failed to exchange GitHub OAuth code",
    );
  }

  const accessToken = tokenData.access_token;
  const scopes = String(tokenData.scope || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const ghHeaders = {
    Authorization: `Bearer ${accessToken}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "AutoDev-Platform",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  const [ghUserRes, ghEmailsRes] = await Promise.all([
    fetch("https://api.github.com/user", { headers: ghHeaders }),
    fetch("https://api.github.com/user/emails", { headers: ghHeaders }),
  ]);

  if (!ghUserRes.ok) {
    throw new UnauthorizedError("Failed to retrieve GitHub user profile");
  }
  const ghUser = await ghUserRes.json();
  const ghEmails = ghEmailsRes.ok ? await ghEmailsRes.json() : [];
  const primaryEmailObj =
    (Array.isArray(ghEmails) &&
      ghEmails.find((e) => e.primary && e.verified)) ||
    (Array.isArray(ghEmails) && ghEmails.find((e) => e.verified));
  const resolvedEmail = (
    primaryEmailObj?.email ||
    ghUser.email ||
    `${ghUser.id}+${ghUser.login}@users.noreply.github.com`
  )
    .toLowerCase()
    .trim();

  const githubId = String(ghUser.id);
  const encryptedToken = encryptSecret(accessToken, env.encryptionKey);

  let user = null;
  if (statePayload.mode === "link" && statePayload.linkUserId) {
    user = await User.findById(statePayload.linkUserId);
    if (!user) throw new NotFoundError("Target account for linking not found");
  } else {
    const existingAccount = await ConnectedAccount.findOne({
      provider: "github",
      providerAccountId: githubId,
    });
    if (existingAccount) {
      user = await User.findById(existingAccount.userId);
    }
    if (!user) {
      user = await User.findOne({ email: resolvedEmail });
    }
    if (!user) {
      user = await User.create({
        name: ghUser.name || ghUser.login,
        email: resolvedEmail,
        avatarUrl: ghUser.avatar_url || "",
      });
    }
  }

  user.lastLoginAt = new Date();
  if (!user.avatarUrl && ghUser.avatar_url) {
    user.avatarUrl = ghUser.avatar_url;
  }
  await user.save();

  await ConnectedAccount.findOneAndUpdate(
    { provider: "github", providerAccountId: githubId },
    {
      userId: user._id,
      provider: "github",
      providerAccountId: githubId,
      email: resolvedEmail,
      username: ghUser.login,
      displayName: ghUser.name || ghUser.login,
      avatarUrl: ghUser.avatar_url || "",
      encryptedAccessToken: encryptedToken,
      scopes,
      linkedAt: new Date(),
    },
    { upsert: true, returnDocument: "after" },
  );

  await GitHubConnection.findOneAndUpdate(
    { userId: user._id },
    {
      userId: user._id,
      githubUserId: githubId,
      username: ghUser.login,
      displayName: ghUser.name || ghUser.login,
      avatarUrl: ghUser.avatar_url || "",
      profileUrl: ghUser.html_url || `https://github.com/${ghUser.login}`,
      encryptedAccessToken: encryptedToken,
      tokenHint: maskSecret(accessToken),
      scopes,
      authMethod: "oauth",
      status: "connected",
    },
    { upsert: true, returnDocument: "after" },
  );

  await logActivity({
    userId: user._id,
    action:
      statePayload.mode === "link"
        ? "GITHUB_ACCOUNT_LINKED"
        : "GITHUB_OAUTH_LOGIN",
    category: "github",
    entityType: "github_connection",
    entityId: ghUser.login,
    description: `Connected GitHub account @${ghUser.login}`,
    ipAddress,
  });

  const jwtToken = signAuthToken(user);
  return {
    token: jwtToken,
    userId: String(user._id),
    redirectTo: statePayload.redirectTo || "/dashboard",
  };
}

export function createGoogleOAuthUrl({ mode = "login", linkUserId = null, redirectTo = "/dashboard" }) {
  const env = getEnv();
  if (!env.googleClientId || !env.googleClientSecret) {
    throw new ValidationError(
      "Google OAuth is not configured in .env (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).",
    );
  }
  const state = createSignedState(
    { provider: "google", mode, linkUserId, redirectTo },
    env.encryptionKey,
  );
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", env.googleClientId);
  url.searchParams.set("redirect_uri", env.googleCallbackUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_OAUTH_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "select_account");
  url.searchParams.set("state", state);
  return url.toString();
}

export async function handleGoogleOAuthCallback({ code, state, ipAddress }) {
  const env = getEnv();
  const statePayload = verifySignedState(state, env.encryptionKey);
  if (statePayload.provider !== "google") {
    throw new ValidationError("OAuth state provider mismatch");
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.googleClientId,
      client_secret: env.googleClientSecret,
      redirect_uri: env.googleCallbackUrl,
      grant_type: "authorization_code",
    }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new UnauthorizedError(
      tokenData.error_description || "Failed to exchange Google OAuth code",
    );
  }

  const userInfoRes = await fetch(
    "https://www.googleapis.com/oauth2/v3/userinfo",
    {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    },
  );
  if (!userInfoRes.ok) {
    throw new UnauthorizedError("Failed to fetch Google user profile");
  }
  const googleUser = await userInfoRes.json();
  const googleId = String(googleUser.sub);
  const email = String(googleUser.email || "").toLowerCase().trim();
  if (!email) {
    throw new ValidationError("Google account did not return a verified email");
  }

  let user = null;
  if (statePayload.mode === "link" && statePayload.linkUserId) {
    user = await User.findById(statePayload.linkUserId);
    if (!user) throw new NotFoundError("Target account for linking not found");
  } else {
    const existingAccount = await ConnectedAccount.findOne({
      provider: "google",
      providerAccountId: googleId,
    });
    if (existingAccount) {
      user = await User.findById(existingAccount.userId);
    }
    if (!user && googleUser.email_verified) {
      user = await User.findOne({ email });
    }
    if (!user) {
      user = await User.create({
        name: googleUser.name || email.split("@")[0],
        email,
        avatarUrl: googleUser.picture || "",
      });
    }
  }

  user.lastLoginAt = new Date();
  if (!user.avatarUrl && googleUser.picture) {
    user.avatarUrl = googleUser.picture;
  }
  await user.save();

  await ConnectedAccount.findOneAndUpdate(
    { provider: "google", providerAccountId: googleId },
    {
      userId: user._id,
      provider: "google",
      providerAccountId: googleId,
      email,
      displayName: googleUser.name || email,
      avatarUrl: googleUser.picture || "",
      encryptedAccessToken: encryptSecret(
        tokenData.access_token,
        env.encryptionKey,
      ),
      encryptedRefreshToken: tokenData.refresh_token
        ? encryptSecret(tokenData.refresh_token, env.encryptionKey)
        : null,
      scopes: GOOGLE_OAUTH_SCOPES,
      linkedAt: new Date(),
    },
    { upsert: true, returnDocument: "after" },
  );

  await logActivity({
    userId: user._id,
    action:
      statePayload.mode === "link"
        ? "GOOGLE_ACCOUNT_LINKED"
        : "GOOGLE_OAUTH_LOGIN",
    category: "auth",
    entityType: "connected_account",
    entityId: email,
    description: `Signed in / linked Google account (${email})`,
    ipAddress,
  });

  const jwtToken = signAuthToken(user);
  return {
    token: jwtToken,
    userId: String(user._id),
    redirectTo: statePayload.redirectTo || "/dashboard",
  };
}
