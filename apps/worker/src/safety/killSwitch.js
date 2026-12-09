import { ErrorCodes, WorkerError } from "../errors.js";

/**
 * Coordinates global pause, project pause, and run cancellation checks,
 * and terminates active sandbox containers/processes on cancellation.
 */
export class KillSwitch {
  /**
   * @param {object} [options]
   * @param {object | null} [options.redis=null]
   * @param {object | null} [options.backendClient=null]
   * @param {string} [options.globalPauseKey="autodev:killswitch:global"]
   * @param {string} [options.projectPausePrefix="autodev:killswitch:project:"]
   * @param {string} [options.runCancelPrefix="autodev:cancel:run:"]
   */
  constructor(options = {}) {
    this.redis = options.redis || null;
    this.backendClient = options.backendClient || null;
    this.globalPauseKey = options.globalPauseKey || "autodev:killswitch:global";
    this.projectPausePrefix = options.projectPausePrefix || "autodev:killswitch:project:";
    this.runCancelPrefix = options.runCancelPrefix || "autodev:cancel:run:";
    this.localCancelledRuns = new Set();
    this.activeTerminators = new Map();
  }

  /**
   * Registers a cleanup/termination callback (e.g. kill Docker container) for an active run.
   * @param {string} runId
   * @param {() => Promise<void> | void} terminatorFn
   * @returns {() => void} unregister function
   */
  registerTerminator(runId, terminatorFn) {
    if (!runId || typeof terminatorFn !== "function") return () => {};
    let set = this.activeTerminators.get(runId);
    if (!set) {
      set = new Set();
      this.activeTerminators.set(runId, set);
    }
    set.add(terminatorFn);
    return () => {
      set.delete(terminatorFn);
      if (set.size === 0) {
        this.activeTerminators.delete(runId);
      }
    };
  }

  /**
   * Cancels an active run locally and terminates any registered sandbox handles.
   * @param {string} runId
   */
  async cancelRun(runId) {
    this.localCancelledRuns.add(runId);
    const terminators = this.activeTerminators.get(runId);
    if (terminators) {
      await Promise.allSettled(Array.from(terminators).map((fn) => Promise.resolve(fn())));
    }
  }

  /**
   * Checks Redis and backend API for global pause, project pause, or run cancellation.
   * @param {{ runId?: string, projectId?: string, project?: object }} params
   */
  async checkStatus({ runId, projectId, project } = {}) {
    if (runId && this.localCancelledRuns.has(runId)) {
      return { blocked: true, reason: "RUN_CANCELLED", message: `Run "${runId}" was cancelled` };
    }

    if (project && (project.isPaused === true || project.paused === true || project.status === "PAUSED" || project.isActive === false)) {
      return {
        blocked: true,
        reason: "PROJECT_PAUSED",
        message: `Project "${projectId || project.id || "unknown"}" is paused`,
      };
    }

    if (this.redis) {
      try {
        const keys = [this.globalPauseKey];
        if (projectId) keys.push(`${this.projectPausePrefix}${projectId}`);
        if (runId) keys.push(`${this.runCancelPrefix}${runId}`);

        const values = await this.redis.mget(...keys);
        if (isTruthyFlag(values[0])) {
          return { blocked: true, reason: "GLOBAL_PAUSED", message: "Global worker kill switch is active" };
        }
        let idx = 1;
        if (projectId) {
          if (isTruthyFlag(values[idx])) {
            return { blocked: true, reason: "PROJECT_PAUSED", message: `Project "${projectId}" is paused` };
          }
          idx += 1;
        }
        if (runId && isTruthyFlag(values[idx])) {
          return { blocked: true, reason: "RUN_CANCELLED", message: `Run "${runId}" cancellation requested` };
        }
      } catch {
        // Redis read failures here shouldn't silently bypass backend check below.
      }
    }

    if (this.backendClient) {
      try {
        const status = await this.backendClient.getKillSwitchStatus(projectId, runId);
        if (status?.globalPaused) {
          return { blocked: true, reason: "GLOBAL_PAUSED", message: "Global kill switch is active via backend" };
        }
        if (status?.projectPaused || status?.paused) {
          return { blocked: true, reason: "PROJECT_PAUSED", message: `Project "${projectId}" is paused via backend` };
        }
        if (status?.runCancelled || status?.cancelled) {
          return { blocked: true, reason: "RUN_CANCELLED", message: `Run "${runId}" was cancelled via backend` };
        }
      } catch (err) {
        // If backend endpoint isn't implemented yet (404), do not block worker execution.
        if (err?.statusCode !== 404 && err?.statusCode !== 501) {
          // Non-404 errors are tolerated if Redis is authoritative, or logged by caller.
        }
      }
    }

    return { blocked: false, reason: null, message: null };
  }

  /**
   * Asserts execution may continue; terminates active sandbox handles and throws WorkerError if blocked.
   */
  async assertActive({ runId, projectId, project, signal } = {}) {
    if (signal?.aborted) {
      if (runId) await this.cancelRun(runId);
      throw new WorkerError(ErrorCodes.RUN_CANCELLED, `Run "${runId || "unknown"}" aborted`, {
        retryable: false,
      });
    }

    const status = await this.checkStatus({ runId, projectId, project });
    if (status.blocked) {
      if (runId) await this.cancelRun(runId);
      const code = status.reason === "RUN_CANCELLED" ? ErrorCodes.RUN_CANCELLED : ErrorCodes.KILL_SWITCH_ACTIVE;
      throw new WorkerError(code, status.message, {
        retryable: false,
        details: { reason: status.reason, runId, projectId },
      });
    }
  }
}

function isTruthyFlag(val) {
  if (val === null || val === undefined) return false;
  const normalized = String(val).trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "paused" || normalized === "cancelled";
}
