import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { executeInSandbox } from "../src/sandbox/executor.js";

function createDockerMock({
  output = "ok",
  exitCode = 0,
  emitOutput = true,
} = {}) {
  const state = {
    options: null,
    started: false,
    killed: false,
    removed: false,
  };
  const docker = {
    modem: {
      demuxStream(stream, stdout, stderr) {
        stream.on("data", (chunk) => stdout.write(chunk));
        stream.once("end", () => {
          stdout.end();
          stderr.end();
        });
        if (emitOutput) {
          setTimeout(() => {
            stream.write(output);
            stream.end();
          }, 0);
        }
      },
    },
    async createContainer(options) {
      state.options = options;
      return {
        start: async () => {
          state.started = true;
        },
        exec: async () => ({
          start: async () => new PassThrough(),
          inspect: async () => ({ ExitCode: exitCode }),
        }),
        kill: async () => {
          state.killed = true;
        },
        wait: async () => ({ StatusCode: 137 }),
        remove: async () => {
          state.removed = true;
        },
      };
    },
  };
  return { docker, state };
}

const config = {
  sandboxMemoryBytes: 512 * 1024 * 1024,
  sandboxCpuCount: 1,
  sandboxPidsLimit: 64,
  sandboxTimeoutMs: 200,
  sandboxNetwork: "none",
  maxOutputBytes: 1024,
};

test("runs commands in a constrained container and captures exit/output details", async () => {
  const { docker, state } = createDockerMock({ output: "verified" });
  const result = await executeInSandbox("C:\\workspace\\repo", "npm test", {
    docker,
    config,
    image: "autodev-sandbox",
  });
  assert.equal(result.stdout, "verified");
  assert.equal(result.exitCode, 0);
  assert.equal(result.timedOut, false);
  assert.equal(state.started, true);
  assert.equal(state.removed, true);
  assert.equal(state.options.HostConfig.NetworkMode, "none");
  assert.equal(state.options.HostConfig.Memory, config.sandboxMemoryBytes);
  assert.equal(state.options.HostConfig.NanoCpus, 1_000_000_000);
  assert.equal(state.options.HostConfig.ReadonlyRootfs, true);
  assert.deepEqual(state.options.HostConfig.CapDrop, ["ALL"]);
});

test("kills and removes containers when a verification command times out", async () => {
  const { docker, state } = createDockerMock({ emitOutput: false });
  const result = await executeInSandbox("C:\\workspace\\repo", "hung command", {
    docker,
    config: { ...config, sandboxTimeoutMs: 10 },
    image: "autodev-sandbox",
  });
  assert.equal(result.exitCode, 124);
  assert.equal(result.timedOut, true);
  assert.equal(state.killed, true);
  assert.equal(state.removed, true);
});
