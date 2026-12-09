import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAiApp } from "../../../ai/src/app.js";
import apiApp from "../../../api/src/app.js";
import { buildRepositoryContext } from "../../src/pipeline/context.js";
import { generatePatch } from "../../src/pipeline/generate.js";
import { validateAndApplyPatch } from "../../src/pipeline/patch.js";
import { BackendClient } from "../../src/utils/backendClient.js";

describe("Cross-Service Integration (Worker -> API -> AI -> Contracts -> Worker)", () => {
  let aiServer;
  let apiServer;
  let apiBaseUrl;
  let tmpWorkspace;

  const savedEnv = {};

  beforeAll(async () => {
    for (const key of ["AI_PROVIDER", "AI_SERVICE_TOKEN", "AI_SERVICE_URL", "INTERNAL_API_SECRET"]) {
      savedEnv[key] = process.env[key];
    }

    process.env.AI_PROVIDER = "mock";
    process.env.AI_SERVICE_TOKEN = "cross-ai-secret";
    process.env.INTERNAL_API_SECRET = "cross-internal-secret";

    const aiApp = createAiApp();
    aiServer = aiApp.listen(0);
    await new Promise((resolve) => aiServer.once("listening", resolve));
    const aiPort = aiServer.address().port;
    process.env.AI_SERVICE_URL = `http://127.0.0.1:${aiPort}`;

    apiServer = apiApp.listen(0);
    await new Promise((resolve) => apiServer.once("listening", resolve));
    apiBaseUrl = `http://127.0.0.1:${apiServer.address().port}`;

    tmpWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), "autodev-cross-"));
    await fs.mkdir(path.join(tmpWorkspace, "src"), { recursive: true });
    await fs.writeFile(
      path.join(tmpWorkspace, "package.json"),
      JSON.stringify({ name: "cross-demo", type: "module" }),
    );
    await fs.writeFile(
      path.join(tmpWorkspace, "src/index.js"),
      "export function greet() {\n  return 'hi';\n}\n",
    );
  });

  afterAll(async () => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }

    await new Promise((resolve) => apiServer.close(() => resolve()));
    await new Promise((resolve) => aiServer.close(() => resolve()));
    await fs.rm(tmpWorkspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it("streams context through Worker -> API /internal/ai/generate-patch -> AI -> patchSchema -> Worker apply", async () => {
    const context = await buildRepositoryContext({
      workspaceDir: tmpWorkspace,
      task: {
        taskId: "T-100",
        title: "Update greet helper",
        description: "Modify src/index.js",
        filesHint: ["src/index.js"],
      },
    });

    const backendClient = new BackendClient({
      baseUrl: apiBaseUrl,
      internalSecret: "cross-internal-secret",
    });

    const generated = await generatePatch({
      backendClient,
      runId: "run-cross-1",
      task: { taskId: "T-100", title: "Update greet helper" },
      conventions: context.conventions,
      repoTree: context.repoTree,
      contextFiles: context.contextFiles,
      attempt: 0,
      maxTokens: 4000,
    });

    expect(Array.isArray(generated.operations)).toBe(true);
    expect(generated.operations.length).toBeGreaterThan(0);

    const applied = await validateAndApplyPatch({
      workspaceDir: tmpWorkspace,
      patchInput: generated,
    });

    expect(applied.changedFiles.length).toBeGreaterThan(0);
  });
});
