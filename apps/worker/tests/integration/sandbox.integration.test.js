import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { ErrorCodes } from "../../src/errors.js";
import { runVerificationChecks } from "../../src/pipeline/checks.js";
import { runInDockerContainer } from "../../src/sandbox/docker.js";
import { SandboxExecutor } from "../../src/sandbox/executor.js";

describe("Docker Sandbox & Verification Integration", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "autodev-sandbox-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it("configures isolated non-root Docker container with limits, no secrets, and cleans up", async () => {
    let capturedCreateOpts = null;
    const removeMock = vi.fn().mockResolvedValue({});
    const killMock = vi.fn().mockResolvedValue({});
    const stream = new PassThrough();

    const fakeDocker = {
      ping: vi.fn().mockResolvedValue("OK"),
      modem: {
        demuxStream(_src, stdoutStream, _stderrStream) {
          stdoutStream.write("tests passed\n");
        },
      },
      createContainer: vi.fn(async (opts) => {
        capturedCreateOpts = opts;
        return {
          attach: vi.fn().mockResolvedValue(stream),
          start: vi.fn().mockResolvedValue({}),
          wait: vi.fn().mockResolvedValue({ StatusCode: 0 }),
          kill: killMock,
          remove: removeMock,
        };
      }),
    };

    const result = await runInDockerContainer({
      docker: fakeDocker,
      workspaceDir: tmpDir,
      command: "npm test",
      sandboxConfig: {
        image: "node:22-alpine",
        cpuLimit: 1.5,
        memoryMb: 512,
        pidsLimit: 64,
        networkMode: "none",
        user: "1000:1000",
      },
      extraEnv: {
        GITHUB_TOKEN: "ghp_should_be_stripped",
        REDIS_URL: "redis://should_be_stripped",
        CUSTOM_SAFE_FLAG: "yes",
      },
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("tests passed");
    expect(removeMock).toHaveBeenCalledWith({ force: true });

    expect(capturedCreateOpts.User).toBe("1000:1000");
    expect(capturedCreateOpts.HostConfig.NetworkMode).toBe("none");
    expect(capturedCreateOpts.HostConfig.CapDrop).toEqual(["ALL"]);
    expect(capturedCreateOpts.HostConfig.SecurityOpt).toEqual(["no-new-privileges:true"]);
    expect(capturedCreateOpts.HostConfig.NanoCpus).toBe(1_500_000_000);
    expect(capturedCreateOpts.HostConfig.Memory).toBe(512 * 1024 * 1024);
    expect(capturedCreateOpts.HostConfig.PidsLimit).toBe(64);
    expect(capturedCreateOpts.HostConfig.Binds).toEqual([`${path.resolve(tmpDir)}:/workspace:rw`]);

    const envJoined = capturedCreateOpts.Env.join("\n");
    expect(envJoined).not.toContain("ghp_should_be_stripped");
    expect(envJoined).not.toContain("REDIS_URL");
    expect(envJoined).toContain("CUSTOM_SAFE_FLAG=yes");
  });

  it("throws clear DOCKER_UNAVAILABLE error when Docker daemon is unreachable and fallback is disabled", async () => {
    const config = loadConfig({ ALLOW_UNSAFE_LOCAL_SANDBOX: "false" });
    const fakeDocker = {
      ping: vi.fn().mockRejectedValue(new Error("connect ENOENT /var/run/docker.sock")),
    };
    const executor = new SandboxExecutor({ config, docker: fakeDocker });

    await expect(
      executor.execute({ workspaceDir: tmpDir, command: "npm test", runId: "r1" }),
    ).rejects.toMatchObject({ code: ErrorCodes.DOCKER_UNAVAILABLE });
  });

  it("runs checks in strict order (install -> lint -> test -> build) and stops on required failure", async () => {
    await fs.writeFile(
      path.join(tmpDir, "package.json"),
      JSON.stringify({
        name: "sample",
        dependencies: { zod: "^4.0.0" },
        scripts: { lint: "eslint .", test: "vitest run", build: "vite build" },
      }),
    );
    await fs.writeFile(path.join(tmpDir, "package-lock.json"), "{}");

    const commandsRun = [];
    const fakeExecutor = {
      execute: vi.fn(async ({ command, networkMode }) => {
        commandsRun.push({ command, networkMode });
        if (command.includes("test")) {
          return { exitCode: 1, stdout: "", stderr: "1 test failed (token=ghp_1234567890abcdefghijklmnop)", durationMs: 25 };
        }
        return { exitCode: 0, stdout: "ok", stderr: "", durationMs: 15 };
      }),
    };

    const config = loadConfig({});
    const outcome = await runVerificationChecks({
      workspaceDir: tmpDir,
      executor: fakeExecutor,
      config,
      runId: "r-checks",
    });

    expect(outcome.passed).toBe(false);
    expect(outcome.failureCode).toBe(ErrorCodes.TEST_FAILED);
    expect(outcome.errorOutput).not.toContain("ghp_1234567890abcdefghijklmnop");
    expect(commandsRun).toEqual([
      { command: "npm ci --ignore-scripts", networkMode: "bridge" },
      { command: "npm run lint", networkMode: "none" },
      { command: "npm run test", networkMode: "none" },
    ]);
    // Must stop before build!
    expect(commandsRun.some((c) => c.command.includes("build"))).toBe(false);
  });

  it("supports explicit development local fallback when configured", async () => {
    await fs.writeFile(
      path.join(tmpDir, "package.json"),
      JSON.stringify({
        name: "local-test",
        scripts: {
          lint: "node -e \"console.log('lint ok')\"",
          test: "node -e \"console.log('test ok')\"",
          build: "node -e \"console.log('build ok')\"",
        },
      }),
    );

    const config = loadConfig({ NODE_ENV: "test", ALLOW_UNSAFE_LOCAL_SANDBOX: "true" });
    const executor = new SandboxExecutor({ config });

    const outcome = await runVerificationChecks({
      workspaceDir: tmpDir,
      executor,
      config,
      runId: "r-local",
    });

    expect(outcome.passed).toBe(true);
    expect(outcome.checks.map((c) => c.name)).toEqual(["lint", "test", "build"]);
  }, 20_000);
});
