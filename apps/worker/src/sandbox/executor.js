import { execa } from "execa";
import { ErrorCodes, WorkerError } from "../errors.js";
import { createDockerClient, runInDockerContainer } from "./docker.js";
import { buildSandboxEnv, buildSandboxLimits } from "./limits.js";

/**
 * Executes repository commands inside Docker by default.
 * A local host fallback is allowed ONLY when `allowUnsafeLocalFallback === true`
 * and `nodeEnv !== "production"`, and logs an explicit security warning.
 */
export class SandboxExecutor {
  /**
   * @param {object} options
   * @param {object} options.config
   * @param {object} [options.docker]
   * @param {object} [options.killSwitch]
   * @param {object} [options.logger]
   * @param {typeof execa} [options.execaImpl=execa]
   */
  constructor(options) {
    this.config = options.config;
    this.sandboxConfig = options.config.sandbox;
    this.docker = options.docker || createDockerClient(this.sandboxConfig);
    this.killSwitch = options.killSwitch || null;
    this.logger = options.logger || null;
    this.execaImpl = options.execaImpl || execa;
  }

  /**
   * Runs a command inside the isolated sandbox.
   */
  async execute({ workspaceDir, command, networkMode, timeoutMs, runId, signal, extraEnv = {} }) {
    const useUnsafeLocal =
      Boolean(this.sandboxConfig.allowUnsafeLocalFallback) && this.config.nodeEnv !== "production";

    if (useUnsafeLocal) {
      return this.executeUnsafeLocalFallback({
        workspaceDir,
        command,
        timeoutMs,
        runId,
        signal,
        extraEnv,
      });
    }

    return runInDockerContainer({
      docker: this.docker,
      workspaceDir,
      command,
      sandboxConfig: this.sandboxConfig,
      networkMode,
      timeoutMs,
      extraEnv,
      runId,
      killSwitch: this.killSwitch,
      signal,
      logger: this.logger,
    });
  }

  /**
   * Explicitly opted-in development-only non-container execution mode.
   * Strips sensitive env vars, enforces timeout and output caps, and never runs in production.
   */
  async executeUnsafeLocalFallback({ workspaceDir, command, timeoutMs, runId, signal, extraEnv = {} }) {
    if (this.config.nodeEnv === "production") {
      throw new WorkerError(
        ErrorCodes.DOCKER_UNAVAILABLE,
        "Unsafe local sandbox fallback is strictly forbidden in production",
      );
    }

    this.logger?.warn(
      "SECURITY WARNING: Executing verification command in ALLOW_UNSAFE_LOCAL_SANDBOX development mode (no Docker isolation)",
      { runId, command },
    );

    const limits = buildSandboxLimits(this.sandboxConfig);
    const effectiveTimeoutMs = timeoutMs ?? limits.timeoutMs;
    const cleanEnv = buildSandboxEnv({
      ...extraEnv,
      PATH: process.env.PATH || "",
      SystemRoot: process.env.SystemRoot || "",
      TEMP: process.env.TEMP || "/tmp",
      TMP: process.env.TMP || "/tmp",
    });

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        throw new WorkerError(ErrorCodes.RUN_CANCELLED, "Execution cancelled");
      }
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    let unregisterTerminator = () => {};
    let childProcess = null;
    if (this.killSwitch && runId) {
      unregisterTerminator = this.killSwitch.registerTerminator(runId, () => {
        controller.abort();
        childProcess?.kill?.("SIGKILL");
      });
    }

    const startTime = Date.now();
    try {
      const subprocess = this.execaImpl(command, {
        cwd: workspaceDir,
        shell: true,
        env: cleanEnv,
        extendEnv: false,
        reject: false,
        timeout: effectiveTimeoutMs,
        cancelSignal: controller.signal,
        maxBuffer: limits.maxOutputBytes,
      });
      childProcess = subprocess;
      const result = await subprocess;
      const durationMs = Date.now() - startTime;

      if (result.timedOut) {
        throw new WorkerError(
          ErrorCodes.EXECUTION_TIMEOUT,
          `Command timed out after ${effectiveTimeoutMs}ms: ${command}`,
          { details: { command, timeoutMs: effectiveTimeoutMs } },
        );
      }

      if (result.isCanceled) {
        throw new WorkerError(ErrorCodes.RUN_CANCELLED, "Execution cancelled");
      }

      const stdout = String(result.stdout || "").slice(0, limits.maxOutputBytes);
      const stderr = String(result.stderr || "").slice(0, limits.maxOutputBytes);

      return {
        exitCode: Number(result.exitCode ?? 1),
        stdout,
        stderr,
        durationMs,
        timedOut: false,
        truncated: false,
      };
    } catch (err) {
      if (err instanceof WorkerError) throw err;
      throw new WorkerError(ErrorCodes.SANDBOX_EXECUTION_ERROR, `Local sandbox command failed: ${err.message}`, {
        cause: err,
      });
    } finally {
      unregisterTerminator();
      if (signal) signal.removeEventListener("abort", onExternalAbort);
    }
  }
}
