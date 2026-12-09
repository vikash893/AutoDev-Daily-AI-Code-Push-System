import { ErrorCodes, WorkerError } from "../errors.js";

/**
 * Replaces `:param` segments in endpoint templates safely.
 * @param {string} template
 * @param {Record<string, string>} params
 */
function interpolatePath(template, params = {}) {
  let result = template;
  for (const [key, value] of Object.entries(params)) {
    result = result.replace(`:${key}`, encodeURIComponent(String(value)));
  }
  return result;
}

/**
 * Configurable internal HTTP adapter for apps/api.
 * Missing backend contracts are routed through configurable endpoint templates
 * rather than hardcoding competing schemas.
 */
export class BackendClient {
  /**
   * @param {object} options
   * @param {string} options.baseUrl
   * @param {string} [options.internalSecret]
   * @param {string} [options.authHeader="x-internal-secret"]
   * @param {number} [options.requestTimeoutMs=30000]
   * @param {number} [options.aiTimeoutMs=120000]
   * @param {Record<string, string>} [options.endpoints]
   * @param {typeof fetch} [options.fetchImpl=fetch]
   * @param {(value: unknown) => unknown} [options.redactFn]
   */
  constructor(options) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.internalSecret = options.internalSecret || "";
    this.authHeader = options.authHeader || "x-internal-secret";
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.aiTimeoutMs = options.aiTimeoutMs ?? 120_000;
    this.endpoints = {
      aiGeneratePatch: "/api/v1/internal/ai/generate-patch",
      run: "/api/v1/internal/runs/:runId",
      runLogs: "/api/v1/internal/runs/:runId/logs",
      task: "/api/v1/internal/tasks/:taskId",
      projectTasks: "/api/v1/internal/projects/:projectId/tasks",
      killSwitch: "/api/v1/internal/kill-switch",
      lock: "/api/v1/internal/locks/:projectId",
      scheduledProjects: "/api/v1/internal/scheduler/projects",
      enqueueRun: "/api/v1/internal/runs",
      ...(options.endpoints || {}),
    };
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.redactFn = options.redactFn || ((v) => v);
  }

  /**
   * @param {string} path
   * @param {object} [opts]
   */
  async request(path, opts = {}) {
    const {
      method = "GET",
      body,
      timeoutMs = this.requestTimeoutMs,
      errorCode = ErrorCodes.BACKEND_API_ERROR,
      headers: extraHeaders = {},
    } = opts;

    const url = `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const headers = {
      Accept: "application/json",
      ...extraHeaders,
    };

    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    if (this.internalSecret) {
      headers[this.authHeader] = this.internalSecret;
      if (!headers.Authorization && !headers.authorization) {
        headers.Authorization = `Bearer ${this.internalSecret}`;
      }
    }

    let response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err?.name === "AbortError") {
        throw new WorkerError(ErrorCodes.EXECUTION_TIMEOUT, `Backend request timed out after ${timeoutMs}ms: ${method} ${path}`, {
          retryable: true,
          details: { method, path, timeoutMs },
          cause: err,
        });
      }
      throw new WorkerError(errorCode, `Backend request failed (${method} ${path}): ${this.redactFn(err?.message || String(err))}`, {
        retryable: true,
        details: { method, path },
        cause: err,
      });
    } finally {
      clearTimeout(timer);
    }

    const rawText = await response.text();
    let parsedBody = null;
    if (rawText.length > 0) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch (err) {
        if (response.ok) {
          throw new WorkerError(errorCode, `Malformed JSON response from backend (${method} ${path})`, {
            retryable: false,
            statusCode: response.status,
            details: { method, path, preview: String(this.redactFn(rawText.slice(0, 300))) },
            cause: err,
          });
        }
        parsedBody = { message: rawText.slice(0, 300) };
      }
    }

    if (!response.ok) {
      const retryAfterHeader = response.headers?.get?.("retry-after");
      const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : undefined;
      const isRateLimited = response.status === 429;
      const isRetryable = isRateLimited || response.status >= 500 || response.status === 408;

      const resolvedCode = isRateLimited ? ErrorCodes.RATE_LIMIT_ERROR : errorCode;
      const message = parsedBody?.error || parsedBody?.message || `HTTP ${response.status} on ${method} ${path}`;

      throw new WorkerError(resolvedCode, String(this.redactFn(message)), {
        retryable: isRetryable,
        statusCode: response.status,
        details: {
          method,
          path,
          statusCode: response.status,
          retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
        },
      });
    }

    return parsedBody;
  }

  async getRun(runId) {
    const path = interpolatePath(this.endpoints.run, { runId });
    return this.request(path, { method: "GET" });
  }

  async updateRunStatus(runId, payload) {
    const path = interpolatePath(this.endpoints.run, { runId });
    return this.request(path, { method: "PATCH", body: payload });
  }

  async sendRunLog(runId, event) {
    const path = interpolatePath(this.endpoints.runLogs, { runId });
    return this.request(path, { method: "POST", body: event });
  }

  async updateTaskStatus(taskId, payload) {
    const path = interpolatePath(this.endpoints.task, { taskId });
    return this.request(path, { method: "PATCH", body: payload });
  }

  async getProjectTasks(projectId) {
    const path = interpolatePath(this.endpoints.projectTasks, { projectId });
    return this.request(path, { method: "GET" });
  }

  async getKillSwitchStatus(projectId, runId) {
    const query = new URLSearchParams();
    if (projectId) query.set("projectId", projectId);
    if (runId) query.set("runId", runId);
    const qs = query.toString();
    const path = qs ? `${this.endpoints.killSwitch}?${qs}` : this.endpoints.killSwitch;
    return this.request(path, { method: "GET" });
  }

  async acquireLock(projectId, runId, ownerToken, ttlMs) {
    const path = interpolatePath(this.endpoints.lock, { projectId });
    return this.request(path, {
      method: "POST",
      body: { projectId, runId, ownerToken, ttlMs },
      errorCode: ErrorCodes.LOCK_ERROR,
    });
  }

  async releaseLock(projectId, ownerToken) {
    const path = interpolatePath(this.endpoints.lock, { projectId });
    return this.request(path, {
      method: "DELETE",
      body: { projectId, ownerToken },
      errorCode: ErrorCodes.LOCK_ERROR,
    });
  }

  async generatePatch(payload) {
    return this.request(this.endpoints.aiGeneratePatch, {
      method: "POST",
      body: payload,
      timeoutMs: this.aiTimeoutMs,
      errorCode: ErrorCodes.AI_API_ERROR,
    });
  }

  async getScheduledProjects() {
    return this.request(this.endpoints.scheduledProjects, { method: "GET" });
  }

  async enqueueRun(payload) {
    return this.request(this.endpoints.enqueueRun, { method: "POST", body: payload });
  }
}

export function createBackendClient(config, redactFn) {
  return new BackendClient({
    baseUrl: config.backend.url,
    internalSecret: config.backend.internalSecret,
    authHeader: config.backend.authHeader,
    requestTimeoutMs: config.backend.requestTimeoutMs,
    aiTimeoutMs: config.backend.aiTimeoutMs,
    endpoints: config.backend.endpoints,
    redactFn,
  });
}
