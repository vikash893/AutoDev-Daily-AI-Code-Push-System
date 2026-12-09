export const PROTECTED_BRANCHES = Object.freeze([
  "main",
  "master",
  "production",
  "prod",
  "release",
]);

export const GITHUB_OAUTH_SCOPES = ["read:user", "user:email", "repo"];

export const GOOGLE_OAUTH_SCOPES = ["openid", "email", "profile"];

export const MAX_AGENT_RETRIES_LIMIT = 3;
export const DEFAULT_AGENT_RETRIES = 2;