import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildRepositoryContext } from "../../src/pipeline/context.js";

describe("Context Builder", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "autodev-ctx-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("filters secrets/binaries/node_modules, prioritizes hints/keywords, and enforces token budget", async () => {
    await fs.mkdir(path.join(tmpDir, "src"), { recursive: true });
    await fs.mkdir(path.join(tmpDir, "node_modules/pkg"), { recursive: true });

    await fs.writeFile(
      path.join(tmpDir, "package.json"),
      JSON.stringify({ name: "demo", type: "module", scripts: { test: "vitest" }, dependencies: { zod: "^4.0.0" } }),
    );
    await fs.writeFile(path.join(tmpDir, "README.md"), "# Demo Repo\nAuthentication and billing helpers.");
    await fs.writeFile(path.join(tmpDir, ".env"), "JWT_SECRET=supersecretvalue123456\n");
    await fs.writeFile(path.join(tmpDir, "secret.pem"), "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n");
    await fs.writeFile(path.join(tmpDir, "node_modules/pkg/index.js"), "export const x = 1;\n");
    await fs.writeFile(path.join(tmpDir, "src/auth.js"), "export function verifyToken() { return true; }\n");
    await fs.writeFile(path.join(tmpDir, "src/unrelated.js"), "export const big = '" + "a".repeat(8000) + "';\n");
    await fs.writeFile(path.join(tmpDir, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

    const ctx = await buildRepositoryContext({
      workspaceDir: tmpDir,
      task: {
        title: "Update auth verifyToken logic",
        description: "Modify src/auth.js to validate expiry",
        fileHints: ["src/auth.js"],
      },
      maxFiles: 5,
      tokenBudget: 700,
    });

    expect(ctx.repoTree).not.toContain(".env");
    expect(ctx.repoTree).not.toContain("secret.pem");
    expect(ctx.repoTree).not.toContain("node_modules/pkg/index.js");
    expect(ctx.selectedPaths).toContain("src/auth.js");
    expect(ctx.selectedPaths).toContain("package.json");
    expect(ctx.selectedPaths).not.toContain("logo.png");
    expect(ctx.estimatedTokens).toBeLessThanOrEqual(750);
    expect(ctx.dependencies.dependencies).toEqual({ zod: "^4.0.0" });
    expect(ctx.conventions).toContain("ES Modules");
    const authEntry = ctx.contextFiles.find((f) => f.path === "src/auth.js");
    expect(authEntry?.sha256).toMatch(/^[a-f0-9]{64}$/);

    const withFilesHint = await buildRepositoryContext({
      workspaceDir: tmpDir,
      task: { title: "Check", description: "Check", filesHint: ["src/auth.js"] },
      maxFiles: 2,
      tokenBudget: 700,
    });
    expect(withFilesHint.selectedPaths).toContain("src/auth.js");
  });
});
