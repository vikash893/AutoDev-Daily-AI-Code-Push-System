import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { simpleGit } from "simple-git";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { ErrorCodes, RunStatuses, TaskStatuses } from "../../src/errors.js";
import { executeRun } from "../../src/runner.js";
import { BackendClient } from "../../src/utils/backendClient.js";

function createMemoryRedis() {
  const store = new Map();
  return {
    store,
    async set(key, value, ...args) {
      if (args.includes("NX") && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    },
    async mget(...keys) {
      return keys.map((k) => store.get(k) ?? null);
    },
    async del(key) {
      return store.delete(key) ? 1 : 0;
    },
    async eval(_script, _numKeys, key, ownerToken, newTtl) {
      if (store.get(key) !== ownerToken) return 0;
      if (newTtl !== undefined) return 1;
      store.delete(key);
      return 1;
    },
  };
}

/**
 * Creates a real bare git repository + initial commit on `main` for genuine clone/branch/commit/push tests.
 */
async function createBareGitRepo(rootDir) {
  const bareDir = path.join(rootDir, "origin.git");
  const seedDir = path.join(rootDir, "seed");
  await fs.mkdir(bareDir, { recursive: true });
  await fs.mkdir(seedDir, { recursive: true });

  await simpleGit(bareDir).init(true, ["--initial-branch=main"]);
  const seedGit = simpleGit(seedDir);
  await seedGit.init(["--initial-branch=main"]);
  await seedGit.addConfig("user.name", "Seed User");
  await seedGit.addConfig("user.email", "seed@example.com");

  await fs.mkdir(path.join(seedDir, "src"), { recursive: true });
  await fs.writeFile(
    path.join(seedDir, "package.json"),
    JSON.stringify(
      {
        name: "demo-target-repo",
        type: "module",
        scripts: {
          lint: "node -e \"console.log('lint ok')\"",
          test: "node --test",
          build: "node -e \"console.log('build ok')\"",
        },
      },
      null,
      2,
    ),
  );
  await fs.writeFile(path.join(seedDir, "README.md"), "# Demo Target Repo\n");
  await fs.writeFile(path.join(seedDir, "src/math.js"), "export function add(a, b) {\n  return a - b;\n}\n");
  await fs.writeFile(
    path.join(seedDir, "src/math.test.js"),
    [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { add } from "./math.js";',
      'test("adds two numbers", () => { assert.equal(add(2, 3), 5); });',
    ].join("\n") + "\n",
  );

  await seedGit.add(["-A"]);
  await seedGit.commit("chore: initial commit");
  await seedGit.addRemote("origin", bareDir);
  await seedGit.push(["-u", "origin", "main"]);

  return bareDir;
}

describe("Complete Runner Pipeline Integration", () => {
  let rootTmp;
  let bareRepoDir;
  let workspaceRoot;

  beforeEach(async () => {
    rootTmp = await fs.mkdtemp(path.join(os.tmpdir(), "autodev-pipe-"));
    workspaceRoot = path.join(rootTmp, "workspaces");
    bareRepoDir = await createBareGitRepo(rootTmp);
  });

  afterEach(async () => {
    await fs.rm(rootTmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it("clones real repo, retries failed verification once, pushes branch, creates PR, keeps task IN_REVIEW, and cleans up", async () => {
    const redis = createMemoryRedis();
    const runStatusUpdates = [];
    const taskStatusUpdates = [];
    const loggedEvents = [];
    let aiCallCount = 0;

    const fakeFetch = vi.fn(async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : null;

      if (url.endsWith("/api/v1/internal/ai/generate-patch")) {
        aiCallCount += 1;
        if (aiCallCount === 1) {
          // Broken first attempt (returns a * b instead of a + b)
          return new Response(
            JSON.stringify({
              patch: JSON.stringify({
                operations: [{ action: "edit", path: "src/math.js", search: "return a - b;", replace: "return a * b;" }],
              }),
              summary: "First attempt at fixing add",
              usage: { inputTokens: 500, outputTokens: 100 },
              model: "test-model",
            }),
            { status: 200 },
          );
        }
        // Corrected second attempt
        return new Response(
          JSON.stringify({
            patch: JSON.stringify({
              operations: [{ action: "edit", path: "src/math.js", search: "return a - b;", replace: "return a + b;" }],
            }),
            summary: "Fix add function to sum a and b",
            usage: { inputTokens: 600, outputTokens: 120 },
            model: "test-model",
          }),
          { status: 200 },
        );
      }

      if (url.includes("/logs")) {
        loggedEvents.push(body);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes("/internal/runs/")) {
        runStatusUpdates.push(body);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes("/internal/tasks/")) {
        taskStatusUpdates.push(body);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes("/kill-switch")) {
        return new Response(JSON.stringify({ globalPaused: false, projectPaused: false }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    const config = loadConfig({
      NODE_ENV: "test",
      WORKSPACE_ROOT: workspaceRoot,
      ALLOW_UNSAFE_LOCAL_SANDBOX: "true",
      INTERNAL_API_SECRET: "test-secret",
      GITHUB_TOKEN: "ghp_testtoken1234567890abcdefghij",
      AI_INPUT_RATE_PAISE: "0.01",
      AI_OUTPUT_RATE_PAISE: "0.02",
    });

    const backendClient = new BackendClient({
      baseUrl: config.backend.url,
      internalSecret: config.backend.internalSecret,
      fetchImpl: fakeFetch,
    });

    const fakeOctokit = {
      rest: {
        pulls: {
          list: vi.fn().mockResolvedValue({ data: [] }),
          create: vi.fn().mockResolvedValue({
            data: {
              number: 42,
              html_url: "https://github.com/acme/demo-repo/pull/42",
              title: "[T-001] Fix add function",
            },
          }),
        },
      },
    };

    const result = await executeRun(
      {
        runId: "run-e2e-1",
        projectId: "proj-1",
        repoUrl: bareRepoDir,
        project: {
          id: "proj-1",
          owner: "acme",
          repo: "demo-repo",
          defaultBranch: "main",
          isActive: true,
        },
        tasks: [
          {
            id: "T-001",
            code: "T-001",
            title: "Fix add function",
            description: "Make add(a, b) return a + b in src/math.js",
            status: "TODO",
            priority: 1,
          },
        ],
      },
      { config, redis, backendClient, octokitClient: fakeOctokit },
    );

    expect(result.status).toBe(RunStatuses.SUCCEEDED);
    expect(result.retriesUsed).toBe(1);
    expect(result.prNumber).toBe(42);
    expect(result.branchName).toBe("autodev/T-001-fix-add-function");
    expect(result.cost.totalCostPaise).toBe(15.4);

    // Branch was actually pushed to bare origin
    const bareBranches = await simpleGit(bareRepoDir).branch(["-a"]);
    expect(bareBranches.all).toContain("autodev/T-001-fix-add-function");

    // Task moved IN_PROGRESS -> IN_REVIEW, NEVER DONE
    expect(taskStatusUpdates.map((u) => u.status)).toEqual([TaskStatuses.IN_PROGRESS, TaskStatuses.IN_REVIEW]);

    // Workspace cleaned up and lock released
    const runWorkspace = path.join(workspaceRoot, "proj-1", "run-e2e-1");
    await expect(fs.access(runWorkspace)).rejects.toThrow();
    expect(redis.store.has("autodev:lock:project:proj-1")).toBe(false);

    // Structured events emitted
    const steps = loggedEvents.map((e) => `${e.step}:${e.status}`);
    expect(steps).toContain("PICK_TASK:SUCCEEDED");
    expect(steps).toContain("CLONE_REPOSITORY:SUCCEEDED");
    expect(steps).toContain("BUILD_CONTEXT:SUCCEEDED");
    expect(steps).toContain("RETRY:SUCCEEDED");
    expect(steps).toContain("PUSH_TO_GITHUB:SUCCEEDED");
    expect(steps).toContain("CREATE_PULL_REQUEST:SUCCEEDED");
  }, 25_000);

  it("stops after 2 retries, marks NEEDS_HUMAN, skips GitHub push/PR, and cleans up on failure", async () => {
    const redis = createMemoryRedis();
    const runUpdates = [];
    const taskUpdates = [];

    const fakeFetch = vi.fn(async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : null;
      if (url.endsWith("/api/v1/internal/ai/generate-patch")) {
        return new Response(
          JSON.stringify({
            patch: JSON.stringify({
              operations: [{ action: "edit", path: "src/math.js", search: "return a - b;", replace: "return a * b;" }],
            }),
            summary: "Broken patch",
          }),
          { status: 200 },
        );
      }
      if (url.includes("/internal/runs/") && !url.includes("/logs")) runUpdates.push(body);
      if (url.includes("/internal/tasks/")) taskUpdates.push(body);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const config = loadConfig({
      NODE_ENV: "test",
      WORKSPACE_ROOT: workspaceRoot,
      ALLOW_UNSAFE_LOCAL_SANDBOX: "true",
      MAX_RETRIES: "2",
    });
    const backendClient = new BackendClient({ baseUrl: config.backend.url, fetchImpl: fakeFetch });
    const fakeOctokit = { rest: { pulls: { list: vi.fn(), create: vi.fn() } } };

    await expect(
      executeRun(
        {
          runId: "run-fail-1",
          projectId: "proj-1",
          repoUrl: bareRepoDir,
          project: { id: "proj-1", owner: "acme", repo: "demo-repo", defaultBranch: "main" },
          tasks: [{ id: "T-002", title: "Fix math", description: "Fix", status: "TODO", priority: 1 }],
        },
        { config, redis, backendClient, octokitClient: fakeOctokit },
      ),
    ).rejects.toMatchObject({
      code: ErrorCodes.TEST_FAILED,
      details: expect.objectContaining({ needsHuman: true }),
    });

    expect(fakeOctokit.rest.pulls.create).not.toHaveBeenCalled();
    const bareBranches = await simpleGit(bareRepoDir).branch(["-a"]);
    expect(bareBranches.all).toEqual(["main"]);

    expect(runUpdates.some((u) => u.status === RunStatuses.NEEDS_HUMAN)).toBe(true);
    expect(taskUpdates.some((u) => u.status === TaskStatuses.NEEDS_HUMAN)).toBe(true);
    expect(redis.store.has("autodev:lock:project:proj-1")).toBe(false);
    await expect(fs.access(path.join(workspaceRoot, "proj-1", "run-fail-1"))).rejects.toThrow();
  }, 25_000);

  it("halts on kill switch cancellation, skips push/PR, and cleans up resources", async () => {
    const redis = createMemoryRedis();
    const runUpdates = [];

    const fakeFetch = vi.fn(async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : null;
      if (url.includes("/internal/runs/") && !url.includes("/logs")) runUpdates.push(body);
      if (url.includes("/kill-switch")) {
        return new Response(JSON.stringify({ runCancelled: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const config = loadConfig({ NODE_ENV: "test", WORKSPACE_ROOT: workspaceRoot });
    const backendClient = new BackendClient({ baseUrl: config.backend.url, fetchImpl: fakeFetch });

    await expect(
      executeRun(
        {
          runId: "run-cancel-1",
          projectId: "proj-1",
          repoUrl: bareRepoDir,
          project: { id: "proj-1", owner: "acme", repo: "demo-repo" },
          tasks: [{ id: "T-003", title: "Cancel me", description: "Desc", status: "TODO", priority: 1 }],
        },
        { config, redis, backendClient },
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.RUN_CANCELLED });

    expect(runUpdates.some((u) => u.status === RunStatuses.CANCELLED)).toBe(true);
    expect(redis.store.has("autodev:lock:project:proj-1")).toBe(false);
  });

  it("supports DRY_RUN without pushing or calling GitHub PR API", async () => {
    const redis = createMemoryRedis();
    const fakeFetch = vi.fn(async (url) => {
      if (url.endsWith("/api/v1/internal/ai/generate-patch")) {
        return new Response(
          JSON.stringify({
            patch: JSON.stringify({
              operations: [{ action: "edit", path: "src/math.js", search: "return a - b;", replace: "return a + b;" }],
            }),
            summary: "Fix add in dry run",
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const config = loadConfig({
      NODE_ENV: "test",
      WORKSPACE_ROOT: workspaceRoot,
      ALLOW_UNSAFE_LOCAL_SANDBOX: "true",
      DRY_RUN: "true",
    });
    const backendClient = new BackendClient({ baseUrl: config.backend.url, fetchImpl: fakeFetch });
    const fakeOctokit = { rest: { pulls: { list: vi.fn(), create: vi.fn() } } };

    const res = await executeRun(
      {
        runId: "run-dry-1",
        projectId: "proj-1",
        repoUrl: bareRepoDir,
        project: { id: "proj-1", owner: "acme", repo: "demo-repo", defaultBranch: "main" },
        tasks: [{ id: "T-004", title: "Dry run fix", description: "Fix", status: "TODO", priority: 1 }],
      },
      { config, redis, backendClient, octokitClient: fakeOctokit },
    );

    expect(res.status).toBe(RunStatuses.SUCCEEDED);
    expect(res.dryRun).toBe(true);
    expect(res.prUrl).toBeNull();
    expect(fakeOctokit.rest.pulls.create).not.toHaveBeenCalled();

    const bareBranches = await simpleGit(bareRepoDir).branch(["-a"]);
    expect(bareBranches.all).toEqual(["main"]);
    expect(redis.store.has("autodev:lock:project:proj-1")).toBe(false);
  }, 25_000);
});
