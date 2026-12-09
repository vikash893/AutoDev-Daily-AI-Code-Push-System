const parseBoolean = (value, fallback) => {
  if (value === undefined) return fallback;
  if (value.toLowerCase() === "true") return true;
  if (value.toLowerCase() === "false") return false;
  throw new Error("Boolean environment values must be true or false");
};

const parsePositiveInteger = (
  value,
  fallback,
  name,
  maximum = Number.MAX_SAFE_INTEGER,
) => {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > maximum) {
    throw new Error(
      `${name} must be a positive integer no greater than ${maximum}`,
    );
  }
  return parsed;
};

export function loadConfig(env = process.env) {
  const apiUrl = env.BACKEND_API_URL;
  const redisUrl = env.REDIS_URL;
  if (!apiUrl) throw new Error("BACKEND_API_URL is required");
  if (!redisUrl) throw new Error("REDIS_URL is required");
  if (!env.WORKER_SERVICE_TOKEN) {
    throw new Error("WORKER_SERVICE_TOKEN is required");
  }

  const parsedApiUrl = new URL(apiUrl);
  if (!["http:", "https:"].includes(parsedApiUrl.protocol)) {
    throw new Error("BACKEND_API_URL must use HTTP or HTTPS");
  }
  if (
    parsedApiUrl.protocol === "http:" &&
    !["localhost", "127.0.0.1", "::1"].includes(parsedApiUrl.hostname)
  ) {
    throw new Error("BACKEND_API_URL must use HTTPS outside localhost");
  }

  const network = env.SANDBOX_NETWORK || "none";
  if (!["none", "bridge"].includes(network)) {
    throw new Error("SANDBOX_NETWORK must be none or bridge");
  }

  const maxRetries = Number(env.MAX_RETRIES ?? 2);
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 2) {
    throw new Error("MAX_RETRIES must be an integer between 0 and 2");
  }

  return {
    apiUrl: parsedApiUrl.origin,
    apiPrefix: env.BACKEND_API_PREFIX || "/api/v1/internal/worker",
    serviceToken: env.WORKER_SERVICE_TOKEN,
    redisUrl,
    queueName: env.WORKER_QUEUE_NAME || "autodev-runs",
    concurrency: parsePositiveInteger(
      env.WORKER_CONCURRENCY,
      2,
      "WORKER_CONCURRENCY",
      32,
    ),
    projectLockRetryMs: parsePositiveInteger(
      env.PROJECT_LOCK_RETRY_MS,
      30000,
      "PROJECT_LOCK_RETRY_MS",
    ),
    maxRetries,
    dryRun: parseBoolean(env.DRY_RUN, true),
    githubToken: env.GITHUB_TOKEN,
    githubRepositoryAllowlist: (env.GITHUB_REPOSITORY_ALLOWLIST || "")
      .split(",")
      .map((repository) => repository.trim().toLowerCase())
      .filter(Boolean),
    workspaceRoot: env.WORKSPACE_ROOT,
    scheduleEnabled: parseBoolean(env.SCHEDULER_ENABLED, false),
    scheduleCron: env.SCHEDULE_CRON || "0 2 * * *",
    sandboxImage: env.SANDBOX_IMAGE || "node:22-bookworm-slim",
    sandboxNetwork: network,
    sandboxTimeoutMs: parsePositiveInteger(
      env.SANDBOX_TIMEOUT_MS,
      10 * 60 * 1000,
      "SANDBOX_TIMEOUT_MS",
      60 * 60 * 1000,
    ),
    sandboxMemoryBytes: parsePositiveInteger(
      env.SANDBOX_MEMORY_BYTES,
      1024 * 1024 * 1024,
      "SANDBOX_MEMORY_BYTES",
      8 * 1024 * 1024 * 1024,
    ),
    sandboxCpuCount: parsePositiveInteger(
      env.SANDBOX_CPU_COUNT,
      2,
      "SANDBOX_CPU_COUNT",
      16,
    ),
    sandboxPidsLimit: parsePositiveInteger(
      env.SANDBOX_PIDS_LIMIT,
      256,
      "SANDBOX_PIDS_LIMIT",
      1024,
    ),
    maxOutputBytes: parsePositiveInteger(
      env.SANDBOX_MAX_OUTPUT_BYTES,
      1024 * 1024,
      "SANDBOX_MAX_OUTPUT_BYTES",
      10 * 1024 * 1024,
    ),
    maxContextTokens: parsePositiveInteger(
      env.AI_MAX_CONTEXT_TOKENS,
      6000,
      "AI_MAX_CONTEXT_TOKENS",
      20000,
    ),
    maxChangedFiles: parsePositiveInteger(
      env.MAX_CHANGED_FILES,
      20,
      "MAX_CHANGED_FILES",
      20,
    ),
    maxChangedLines: parsePositiveInteger(
      env.MAX_CHANGED_LINES,
      2000,
      "MAX_CHANGED_LINES",
      10000,
    ),
    maxChangedBytes: parsePositiveInteger(
      env.MAX_CHANGED_BYTES,
      2 * 1024 * 1024,
      "MAX_CHANGED_BYTES",
      10 * 1024 * 1024,
    ),
  };
}
