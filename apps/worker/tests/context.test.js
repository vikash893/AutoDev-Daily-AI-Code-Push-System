import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildContext } from "../src/pipeline/context.js";

test("builds task-relevant context within the token budget and excludes secrets", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "autodev-context-"));
  try {
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "README.md"), "# Demo\n");
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ dependencies: { react: "^19" } }),
    );
    await writeFile(
      path.join(root, "src", "app.js"),
      "export const app = true;\n".repeat(100),
    );
    await writeFile(path.join(root, ".env"), "SECRET=do-not-send");
    const context = await buildContext(
      root,
      { fileHints: ["src/app.js"] },
      { maxTokens: 200 },
    );
    assert.ok(context.tokenEstimate <= 200);
    assert.ok(
      context.contextFiles.some(({ path: file }) => file === "src/app.js"),
    );
    assert.ok(context.dependencies.dependencies.react);
    assert.ok(!JSON.stringify(context).includes("do-not-send"));
    assert.ok(context.repoTree.includes("src/app.js"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
