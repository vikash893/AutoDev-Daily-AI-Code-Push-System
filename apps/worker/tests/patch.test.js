import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applyPatch } from "../src/pipeline/patch.js";

async function withRepository(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), "autodev-test-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("creates a new file and edits an exact unique match", async () => {
  await withRepository(async (root) => {
    await mkdir(path.join(root, "src"));
    await writeFile(
      path.join(root, "src", "value.js"),
      "export const value = 1;\n",
    );
    const result = await applyPatch(root, {
      summary: "Add and edit source",
      operations: [
        {
          action: "edit",
          path: "src/value.js",
          search: "value = 1",
          replace: "value = 2",
        },
        {
          action: "create",
          path: "src/new.js",
          content: "export default true;\n",
        },
      ],
    });
    assert.deepEqual(result.files, ["src/value.js", "src/new.js"]);
    assert.match(
      await readFile(path.join(root, "src", "value.js"), "utf8"),
      /value = 2/,
    );
  });
});

test("requires replace hashes and refuses stale or unrelated file overwrites", async () => {
  await withRepository(async (root) => {
    await writeFile(path.join(root, "file.txt"), "current");
    const hash = createHash("sha256").update("old").digest("hex");
    await assert.rejects(
      applyPatch(root, {
        summary: "Replace file",
        operations: [
          {
            action: "replace",
            path: "file.txt",
            content: "new",
            expectedHash: hash,
          },
        ],
      }),
      /changed since context/,
    );
    await assert.rejects(
      applyPatch(root, {
        summary: "Create over existing",
        operations: [{ action: "create", path: "file.txt", content: "new" }],
      }),
      /overwrite existing/,
    );
  });
});

test("rejects traversal, ambiguous edits, oversized patches, and secrets", async () => {
  await withRepository(async (root) => {
    await writeFile(path.join(root, "duplicate.txt"), "same\nsame\n");
    await assert.rejects(
      applyPatch(root, {
        summary: "Escape",
        operations: [
          { action: "create", path: "../outside.txt", content: "no" },
        ],
      }),
      /forbidden file path/,
    );
    await assert.rejects(
      applyPatch(root, {
        summary: "Ambiguous edit",
        operations: [
          {
            action: "edit",
            path: "duplicate.txt",
            search: "same",
            replace: "changed",
          },
        ],
      }),
      /exactly once/,
    );
    await assert.rejects(
      applyPatch(
        root,
        {
          summary: "Too many lines",
          operations: [
            { action: "create", path: "large.txt", content: "a\nb\nc\n" },
          ],
        },
        { maxChangedLines: 2 },
      ),
      /more than 2 lines/,
    );
    await assert.rejects(
      applyPatch(root, {
        summary: "Secret",
        operations: [
          {
            action: "create",
            path: "secret.js",
            content: 'const token = "ghp_abcdefghijklmnopqrstuvwxyz012345";',
          },
        ],
      }),
      /Secret scan blocked/,
    );
  });
});

test("requires the expected content hash before replacing an existing file", async () => {
  await withRepository(async (root) => {
    const initial = "before\n";
    await writeFile(path.join(root, "file.txt"), initial);
    const result = await applyPatch(root, {
      summary: "Replace",
      operations: [
        {
          action: "replace",
          path: "file.txt",
          content: "after\n",
          expectedHash: createHash("sha256").update(initial).digest("hex"),
        },
      ],
    });
    assert.equal(result.files[0], "file.txt");
    assert.equal(
      await readFile(path.join(root, "file.txt"), "utf8"),
      "after\n",
    );
  });
});
