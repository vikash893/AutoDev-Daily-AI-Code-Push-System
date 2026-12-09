import { Writable } from "node:stream";
import { getSandboxLimits } from "./limits.js";

function boundedCollector(limit) {
  const chunks = [];
  let length = 0;
  return {
    stream: new Writable({
      write(chunk, _encoding, callback) {
        const remaining = limit - length;
        if (remaining > 0) {
          const value = Buffer.from(chunk).subarray(0, remaining);
          chunks.push(value);
          length += value.length;
        }
        callback();
      },
    }),
    text: () => Buffer.concat(chunks).toString("utf8"),
  };
}

function dockerOptions(repositoryPath, image, limits) {
  return {
    Image: image,
    Cmd: ["/bin/sh", "-lc", "while :; do sleep 3600; done"],
    WorkingDir: "/workspace",
    User: "1000:1000",
    AttachStdout: true,
    AttachStderr: true,
    Tty: false,
    Env: ["CI=true", "NODE_ENV=test", "HOME=/tmp"],
    HostConfig: {
      AutoRemove: false,
      Binds: [`${repositoryPath}:/workspace:rw`],
      NetworkMode: limits.networkMode,
      ReadonlyRootfs: true,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges:true"],
      Memory: limits.memory,
      NanoCpus: limits.nanoCpus,
      PidsLimit: limits.pidsLimit,
      Tmpfs: {
        "/tmp": "rw,noexec,nosuid,size=64m",
      },
    },
  };
}

export async function executeInSandbox(repositoryPath, command, options = {}) {
  if (!command || typeof command !== "string" || command.length > 2000) {
    throw new Error(
      "Sandbox command must be a non-empty string of at most 2000 characters",
    );
  }
  const limits = getSandboxLimits(options.config);
  const docker = options.docker;
  if (!docker) throw new Error("Docker client is required");
  const container = await docker.createContainer(
    dockerOptions(repositoryPath, options.image, limits),
  );
  const stdout = boundedCollector(limits.outputLimitBytes);
  const stderr = boundedCollector(limits.outputLimitBytes);
  const startedAt = Date.now();
  let stream;
  let timeout;
  let cancelTimer;
  try {
    await container.start();
    const exec = await container.exec({
      Cmd: ["/bin/sh", "-lc", command],
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
      Env: ["CI=true", "NODE_ENV=test", "HOME=/tmp"],
      WorkingDir: "/workspace",
    });
    stream = await exec.start({ hijack: true, stdin: false });
    docker.modem.demuxStream(stream, stdout.stream, stderr.stream);
    const streamFinished = new Promise((resolve, reject) => {
      stream.once("end", resolve);
      stream.once("error", reject);
    });
    const timeoutResult = new Promise((resolve) => {
      timeout = setTimeout(() => resolve({ timedOut: true }), limits.timeoutMs);
    });
    let cancellationError;
    const cancellationResult =
      typeof options.shouldCancel === "function"
        ? new Promise((resolve) => {
            let checking = false;
            cancelTimer = setInterval(async () => {
              if (cancellationError || checking) return;
              checking = true;
              try {
                await options.shouldCancel();
              } catch (error) {
                cancellationError = error;
                resolve({ cancelled: true });
              } finally {
                checking = false;
              }
            }, 1000);
          })
        : new Promise(() => {});
    const result = await Promise.race([
      streamFinished.then(() => ({ completed: true })),
      timeoutResult,
      cancellationResult,
    ]);
    if (result.cancelled) {
      await container.kill({ signal: "SIGKILL" }).catch((error) => {
        if (error.statusCode !== 304) throw error;
      });
      await container.wait();
      throw cancellationError;
    }
    if (result.timedOut) {
      await container.kill({ signal: "SIGKILL" }).catch((error) => {
        if (error.statusCode !== 304) throw error;
      });
      await container.wait();
      return {
        stdout: stdout.text(),
        stderr: stderr.text(),
        exitCode: 124,
        timedOut: true,
        durationMs: Date.now() - startedAt,
      };
    }
    const inspection = await exec.inspect();
    return {
      stdout: stdout.text(),
      stderr: stderr.text(),
      exitCode: inspection.ExitCode,
      timedOut: false,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timeout);
    clearInterval(cancelTimer);
    stream?.destroy();
    await container.remove({ force: true });
  }
}
