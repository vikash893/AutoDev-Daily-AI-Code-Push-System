import path from "node:path";
import Docker from "dockerode";
import { ErrorCodes, WorkerError } from "../errors.js";
import { buildSandboxEnv, buildSandboxLimits, createBoundedOutputStream, toDockerEnvArray } from "./limits.js";

/**
 * Creates a Dockerode client from configuration.
 * @param {object} [sandboxConfig={}]
 */
export function createDockerClient(sandboxConfig = {}) {
  const opts = {};
  if (sandboxConfig.dockerSocketPath) {
    opts.socketPath = sandboxConfig.dockerSocketPath;
  }
  return new Docker(opts);
}

/**
 * Verifies Docker daemon reachability and fails clearly if unavailable.
 * @param {Docker} docker
 */
export async function checkDockerAvailability(docker) {
  try {
    await docker.ping();
    return true;
  } catch (err) {
    throw new WorkerError(
      ErrorCodes.DOCKER_UNAVAILABLE,
      `Docker daemon is unavailable: ${err?.message || String(err)}`,
      { retryable: true, cause: err },
    );
  }
}

/**
 * Executes a shell command inside a hardened, short-lived Docker container.
 * - Mounts ONLY the isolated temporary workspace at `/workspace`
 * - Never mounts host root or Docker socket
 * - Runs as non-root with dropped capabilities and CPU/memory/PID/timeout limits
 * - Always cleans up the container in `finally`
 */
export async function runInDockerContainer({
  docker,
  workspaceDir,
  command,
  sandboxConfig = {},
  networkMode,
  timeoutMs,
  extraEnv = {},
  runId,
  killSwitch,
  signal,
  logger,
}) {
  const client = docker || createDockerClient(sandboxConfig);
  await checkDockerAvailability(client);

  const limits = buildSandboxLimits(sandboxConfig);
  const effectiveTimeoutMs = timeoutMs ?? limits.timeoutMs;
  const effectiveNetwork = networkMode ?? sandboxConfig.networkMode ?? "none";
  const image = sandboxConfig.image || "node:22-alpine";
  const resolvedWorkspace = path.resolve(workspaceDir);

  const envMap = buildSandboxEnv(extraEnv);
  const stdoutCollector = createBoundedOutputStream(limits.maxOutputBytes);
  const stderrCollector = createBoundedOutputStream(limits.maxOutputBytes);

  let container = null;
  let unregisterTerminator = () => {};
  let timer = null;
  let timedOut = false;
  let cancelled = false;

  const terminateContainer = async () => {
    if (!container) return;
    try {
      await container.kill();
    } catch {
      // Container may already be stopped/exited
    }
  };

  try {
    container = await client.createContainer({
      Image: image,
      Cmd: ["sh", "-lc", command],
      WorkingDir: "/workspace",
      User: sandboxConfig.user || "1000:1000",
      Env: toDockerEnvArray(envMap),
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
      HostConfig: {
        Binds: [`${resolvedWorkspace}:/workspace:rw`],
        NanoCpus: limits.nanoCpus,
        Memory: limits.memoryBytes,
        MemorySwap: limits.memorySwapBytes,
        PidsLimit: limits.pidsLimit,
        NetworkMode: effectiveNetwork,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges:true"],
        AutoRemove: false,
      },
    });

    if (killSwitch && runId) {
      unregisterTerminator = killSwitch.registerTerminator(runId, terminateContainer);
    }

    const onAbort = () => {
      cancelled = true;
      void terminateContainer();
    };
    if (signal) {
      if (signal.aborted) {
        cancelled = true;
        throw new WorkerError(ErrorCodes.RUN_CANCELLED, "Sandbox execution cancelled before start");
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    const stream = await container.attach({
      stream: true,
      stdout: true,
      stderr: true,
    });
    client.modem.demuxStream(stream, stdoutCollector.stream, stderrCollector.stream);

    const startTime = Date.now();
    await container.start();

    const waitPromise = container.wait();
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(async () => {
        timedOut = true;
        await terminateContainer();
        reject(
          new WorkerError(
            ErrorCodes.EXECUTION_TIMEOUT,
            `Sandbox command timed out after ${effectiveTimeoutMs}ms`,
            { retryable: false, details: { command, timeoutMs: effectiveTimeoutMs } },
          ),
        );
      }, effectiveTimeoutMs);
      if (typeof timer.unref === "function") timer.unref();
    });

    let waitResult;
    try {
      waitResult = await Promise.race([waitPromise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }

    // Wait briefly for demuxed stream to flush remaining chunks
    await new Promise((resolve) => setTimeout(resolve, 25));

    if (cancelled) {
      throw new WorkerError(ErrorCodes.RUN_CANCELLED, "Sandbox execution cancelled");
    }

    const durationMs = Date.now() - startTime;
    const exitCode = Number(waitResult?.StatusCode ?? 1);

    return {
      exitCode,
      stdout: stdoutCollector.getOutput(),
      stderr: stderrCollector.getOutput(),
      durationMs,
      timedOut,
      truncated: stdoutCollector.isTruncated() || stderrCollector.isTruncated(),
    };
  } catch (err) {
    if (err instanceof WorkerError) throw err;
    const msg = err?.message || String(err);
    if (msg.toLowerCase().includes("no such image")) {
      throw new WorkerError(
        ErrorCodes.DOCKER_UNAVAILABLE,
        `Sandbox Docker image "${image}" is not available locally. Pull it first with: docker pull ${image}`,
        { retryable: false, cause: err },
      );
    }
    throw new WorkerError(ErrorCodes.SANDBOX_EXECUTION_ERROR, `Docker sandbox execution failed: ${msg}`, {
      retryable: false,
      cause: err,
    });
  } finally {
    unregisterTerminator();
    if (timer) clearTimeout(timer);
    if (container) {
      try {
        await container.remove({ force: true });
      } catch (removeErr) {
        logger?.warn("Failed to remove sandbox container", {
          runId,
          error: removeErr?.message || String(removeErr),
        });
      }
    }
  }
}
