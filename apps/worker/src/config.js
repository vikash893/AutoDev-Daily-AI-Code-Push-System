import os from "node:os";
import path from "node:path";
import { z } from "zod";

const booleanFromEnv = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === "boolean") return val;
    const normalized = val.trim().toLowerCase();
    return normalized === "true" || normalized === "1" || normalized === "yes";
  });

const configSchema = z.object({
  nodeEnv: z.enum(["development", "test", "production"]).default("development"),
  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),

  redis: z.object({
    url: z.string().min(1).default("redis://localhost:6379"),
  }),

  queue: z.object({
    name: z.string().min(1).default("autodev-runs"),
    concurrency: z.coerce.number().int().min(1).max(50).default(2),
    maxStalledCount: z.coerce.number().int().min(1).default(2),
    lockDurationMs: z.coerce.number().int().min(5000).default(300_000),
    shutdownTimeoutMs: z.coerce.number().int().min(1000).default(30_000),
  }),

  backend: z.object({
    url: z.string().url().default("http://localhost:4000"),
    internalSecret: z.string().default(""),
    authHeader: z.string().min(1).default("x-internal-secret"),
    requestTimeoutMs: z.coerce.number().int().min(1000).default(30_000),
    aiTimeoutMs: z.coerce.number().int().min(1000).default(120_000),
    endpoints: z.object({
      aiGeneratePatch: z.string().min(1).default("/api/v1/internal/ai/generate-patch"),
      run: z.string().min(1).default("/api/v1/internal/runs/:runId"),
      runLogs: z.string().min(1).default("/api/v1/internal/runs/:runId/logs"),
      task: z.string().min(1).default("/api/v1/internal/tasks/:taskId"),
      projectTasks: z.string().min(1).default("/api/v1/internal/projects/:projectId/tasks"),
      killSwitch: z.string().min(1).default("/api/v1/internal/kill-switch"),
      lock: z.string().min(1).default("/api/v1/internal/locks/:projectId"),
      scheduledProjects: z.string().min(1).default("/api/v1/internal/scheduler/projects"),
      enqueueRun: z.string().min(1).default("/api/v1/internal/runs"),
    }),
    lockMode: z.enum(["redis", "backend", "hybrid"]).default("redis"),
  }),

  git: z.object({
    workspaceRoot: z.string().min(1).default(path.join(os.tmpdir(), "autodev-workspaces")),
    preserveWorkspaceOnDebug: booleanFromEnv.default(false),
    defaultBaseBranch: z.string().min(1).default("main"),
    githubToken: z.string().default(""),
    authorName: z.string().min(1).default("AutoDev Bot"),
    authorEmail: z.string().min(1).default("autodev-bot@users.noreply.github.com"),
    coAuthor: z.string().default(""),
  }),

  modes: z.object({
    dryRun: booleanFromEnv.default(false),
    prOnly: booleanFromEnv.default(true),
  }),

  sandbox: z.object({
    dockerSocketPath: z.string().default(""),
    image: z.string().min(1).default("node:22-alpine"),
    cpuLimit: z.coerce.number().positive().max(32).default(1.0),
    memoryMb: z.coerce.number().int().min(128).max(32768).default(1024),
    pidsLimit: z.coerce.number().int().min(16).max(4096).default(128),
    timeoutMs: z.coerce.number().int().min(1000).default(300_000),
    networkMode: z.string().min(1).default("none"),
    installNetworkMode: z.string().min(1).default("bridge"),
    maxOutputBytes: z.coerce.number().int().min(4096).default(262_144),
    user: z.string().min(1).default("1000:1000"),
    allowUnsafeLocalFallback: booleanFromEnv.default(false),
  }),

  patch: z.object({
    maxRetries: z.coerce.number().int().min(0).max(2).default(2),
    maxChangedFiles: z.coerce.number().int().min(1).max(200).default(15),
    maxChangedLines: z.coerce.number().int().min(1).max(20_000).default(1000),
    allowLockfileChanges: booleanFromEnv.default(false),
  }),

  ai: z.object({
    maxTokens: z.coerce.number().int().min(256).max(200_000).default(8000),
    contextMaxFiles: z.coerce.number().int().min(1).max(200).default(30),
    contextMaxFileBytes: z.coerce.number().int().min(512).max(524_288).default(32_768),
    contextTokenBudget: z.coerce.number().int().min(256).max(150_000).default(6000),
    inputRatePaise: z.coerce.number().min(0).default(0),
    outputRatePaise: z.coerce.number().min(0).default(0),
  }),

  lock: z.object({
    ttlMs: z.coerce.number().int().min(5000).default(900_000),
    renewIntervalMs: z.coerce.number().int().min(1000).default(60_000),
  }),

  scheduler: z.object({
    enabled: booleanFromEnv.default(false),
    mode: z.enum(["backend", "worker"]).default("backend"),
    pollIntervalMs: z.coerce.number().int().min(5000).default(60_000),
    globalConcurrency: z.coerce.number().int().min(1).max(50).default(2),
    missedPolicy: z.enum(["skip", "run_once"]).default("skip"),
  }),
});

/**
 * Loads and validates worker configuration from environment variables.
 * Never embeds hardcoded secrets or credentials.
 * @param {NodeJS.ProcessEnv} [env=process.env]
 */
export function loadConfig(env = process.env) {
  const raw = {
    nodeEnv: env.NODE_ENV || undefined,
    logLevel: env.LOG_LEVEL || undefined,
    redis: {
      url: env.REDIS_URL || undefined,
    },
    queue: {
      name: env.WORKER_QUEUE_NAME || undefined,
      concurrency: env.WORKER_CONCURRENCY || undefined,
      maxStalledCount: env.WORKER_MAX_STALLED_COUNT || undefined,
      lockDurationMs: env.WORKER_LOCK_DURATION_MS || undefined,
      shutdownTimeoutMs: env.WORKER_SHUTDOWN_TIMEOUT_MS || undefined,
    },
    backend: {
      url: env.BACKEND_URL || env.BACKEND_API_URL || undefined,
      internalSecret: env.INTERNAL_API_SECRET || env.WORKER_SERVICE_TOKEN || "",
      authHeader: env.INTERNAL_AUTH_HEADER || undefined,
      requestTimeoutMs: env.BACKEND_REQUEST_TIMEOUT_MS || undefined,
      aiTimeoutMs: env.AI_REQUEST_TIMEOUT_MS || undefined,
      endpoints: {
        aiGeneratePatch: env.AI_GENERATE_PATCH_PATH || undefined,
        run: env.BACKEND_RUN_PATH_TEMPLATE || undefined,
        runLogs: env.BACKEND_RUN_LOGS_PATH_TEMPLATE || undefined,
        task: env.BACKEND_TASK_PATH_TEMPLATE || undefined,
        projectTasks: env.BACKEND_PROJECT_TASKS_PATH_TEMPLATE || undefined,
        killSwitch: env.BACKEND_KILL_SWITCH_PATH || undefined,
        lock: env.BACKEND_LOCK_PATH_TEMPLATE || undefined,
        scheduledProjects: env.BACKEND_SCHEDULER_PROJECTS_PATH || undefined,
        enqueueRun: env.BACKEND_ENQUEUE_RUN_PATH || undefined,
      },
      lockMode: env.BACKEND_LOCK_MODE || undefined,
    },
    git: {
      workspaceRoot: env.WORKSPACE_ROOT || undefined,
      preserveWorkspaceOnDebug: env.DEBUG_PRESERVE_WORKSPACE ?? undefined,
      defaultBaseBranch: env.DEFAULT_BASE_BRANCH || undefined,
      githubToken: env.GITHUB_TOKEN || "",
      authorName: env.GIT_AUTHOR_NAME || undefined,
      authorEmail: env.GIT_AUTHOR_EMAIL || undefined,
      coAuthor: env.GIT_CO_AUTHOR || "",
    },
    modes: {
      dryRun: env.DRY_RUN ?? undefined,
      prOnly: env.PR_ONLY ?? undefined,
    },
    sandbox: {
      dockerSocketPath: env.DOCKER_SOCKET_PATH || "",
      image: env.SANDBOX_IMAGE || undefined,
      cpuLimit: env.SANDBOX_CPU_LIMIT || undefined,
      memoryMb: env.SANDBOX_MEMORY_MB || undefined,
      pidsLimit: env.SANDBOX_PIDS_LIMIT || undefined,
      timeoutMs: env.SANDBOX_TIMEOUT_MS || undefined,
      networkMode: env.SANDBOX_NETWORK_MODE || undefined,
      installNetworkMode: env.SANDBOX_INSTALL_NETWORK_MODE || undefined,
      maxOutputBytes: env.SANDBOX_MAX_OUTPUT_BYTES || undefined,
      user: env.SANDBOX_USER || undefined,
      allowUnsafeLocalFallback: env.ALLOW_UNSAFE_LOCAL_SANDBOX ?? undefined,
    },
    patch: {
      maxRetries: env.MAX_RETRIES ?? undefined,
      maxChangedFiles: env.MAX_CHANGED_FILES || undefined,
      maxChangedLines: env.MAX_CHANGED_LINES || undefined,
      allowLockfileChanges: env.ALLOW_LOCKFILE_CHANGES ?? undefined,
    },
    ai: {
      maxTokens: env.AI_MAX_TOKENS || env.AI_MAX_CONTEXT_TOKENS || undefined,
      contextMaxFiles: env.CONTEXT_MAX_FILES || undefined,
      contextMaxFileBytes: env.CONTEXT_MAX_FILE_BYTES || undefined,
      contextTokenBudget: env.CONTEXT_TOKEN_BUDGET || undefined,
      inputRatePaise: env.AI_INPUT_RATE_PAISE ?? undefined,
      outputRatePaise: env.AI_OUTPUT_RATE_PAISE ?? undefined,
    },
    lock: {
      ttlMs: env.PROJECT_LOCK_TTL_MS || undefined,
      renewIntervalMs: env.PROJECT_LOCK_RENEW_INTERVAL_MS || undefined,
    },
    scheduler: {
      enabled: env.ENABLE_SCHEDULER ?? env.SCHEDULER_ENABLED ?? undefined,
      mode: env.SCHEDULER_MODE || undefined,
      pollIntervalMs: env.SCHEDULER_POLL_INTERVAL_MS || undefined,
      globalConcurrency: env.SCHEDULER_GLOBAL_CONCURRENCY || undefined,
      missedPolicy: env.SCHEDULER_MISSED_POLICY || undefined,
    },
  };

  return configSchema.parse(raw);
}

/**
 * Extracts sensitive configuration values for registration with the log redactor.
 * @param {ReturnType<typeof loadConfig>} config
 * @returns {string[]}
 */
export function extractConfiguredSecrets(config) {
  const secrets = [];
  if (config.backend.internalSecret) secrets.push(config.backend.internalSecret);
  if (config.git.githubToken) secrets.push(config.git.githubToken);
  try {
    const parsed = new URL(config.redis.url);
    if (parsed.password) secrets.push(parsed.password);
    if (parsed.username) secrets.push(parsed.username);
  } catch {
    // Ignore malformed URL here; Redis client handles connection validation.
  }
  return secrets;
}
