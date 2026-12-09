export const ErrorCodes = Object.freeze({
  REDIS_CONNECTION_ERROR: "REDIS_CONNECTION_ERROR",
  GITHUB_AUTH_ERROR: "GITHUB_AUTH_ERROR",
  REPO_CLONE_ERROR: "REPO_CLONE_ERROR",
  REPO_NOT_FOUND: "REPO_NOT_FOUND",
  AI_API_ERROR: "AI_API_ERROR",
  RATE_LIMIT_ERROR: "RATE_LIMIT_ERROR",
  INVALID_PATCH: "INVALID_PATCH",
  PATCH_APPLY_ERROR: "PATCH_APPLY_ERROR",
  DOCKER_UNAVAILABLE: "DOCKER_UNAVAILABLE",
  SANDBOX_EXECUTION_ERROR: "SANDBOX_EXECUTION_ERROR",
  EXECUTION_TIMEOUT: "EXECUTION_TIMEOUT",
  LINT_FAILED: "LINT_FAILED",
  TEST_FAILED: "TEST_FAILED",
  BUILD_FAILED: "BUILD_FAILED",
  SECRET_DETECTED: "SECRET_DETECTED",
  GIT_PUSH_ERROR: "GIT_PUSH_ERROR",
  PR_CREATION_ERROR: "PR_CREATION_ERROR",
  LOCK_ERROR: "LOCK_ERROR",
  RUN_CANCELLED: "RUN_CANCELLED",
  KILL_SWITCH_ACTIVE: "KILL_SWITCH_ACTIVE",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  TASK_PICKER_ERROR: "TASK_PICKER_ERROR",
  BACKEND_API_ERROR: "BACKEND_API_ERROR",
});

export const RunStatuses = Object.freeze({
  QUEUED: "QUEUED",
  RUNNING: "RUNNING",
  SUCCEEDED: "SUCCEEDED",
  FAILED: "FAILED",
  NEEDS_HUMAN: "NEEDS_HUMAN",
  CANCELLED: "CANCELLED",
});

export const TaskStatuses = Object.freeze({
  BACKLOG: "BACKLOG",
  TODO: "TODO",
  IN_PROGRESS: "IN_PROGRESS",
  IN_REVIEW: "IN_REVIEW",
  NEEDS_HUMAN: "NEEDS_HUMAN",
  DONE: "DONE",
});

export const LogSteps = Object.freeze({
  PICK_TASK: "PICK_TASK",
  CLONE_REPOSITORY: "CLONE_REPOSITORY",
  BUILD_CONTEXT: "BUILD_CONTEXT",
  GENERATE_CODE: "GENERATE_CODE",
  APPLY_PATCH: "APPLY_PATCH",
  VERIFY_CODE: "VERIFY_CODE",
  RETRY: "RETRY",
  PUSH_TO_GITHUB: "PUSH_TO_GITHUB",
  CREATE_PULL_REQUEST: "CREATE_PULL_REQUEST",
});

/**
 * Structured error for all worker pipeline, sandbox, safety, and integration failures.
 */
export class WorkerError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {object} [options]
   * @param {boolean} [options.retryable=false]
   * @param {number} [options.statusCode]
   * @param {Record<string, unknown>} [options.details]
   * @param {Error} [options.cause]
   */
  constructor(code, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = "WorkerError";
    this.code = code;
    this.retryable = Boolean(options.retryable);
    this.statusCode = options.statusCode ?? null;
    this.details = options.details ?? {};
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      statusCode: this.statusCode,
      details: this.details,
    };
  }
}

export function isWorkerError(err) {
  return err instanceof WorkerError || (Boolean(err) && err.name === "WorkerError" && typeof err.code === "string");
}

export function toWorkerError(err, fallbackCode = ErrorCodes.BACKEND_API_ERROR) {
  if (err instanceof WorkerError) {
    return err;
  }
  const message = err instanceof Error ? err.message : String(err);
  return new WorkerError(fallbackCode, message, {
    retryable: false,
    cause: err instanceof Error ? err : undefined,
  });
}
