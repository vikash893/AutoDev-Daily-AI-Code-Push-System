import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ErrorCodes } from "../../src/errors.js";
import {
  applyPreparedPatch,
  parsePatchOperations,
  validateAndApplyPatch,
  validateAndPreparePatch,
  validateTargetPath,
} from "../../src/pipeline/patch.js";

describe("Patch Validation and Application", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "autodev-patch-"));
    await fs.mkdir(path.join(tmpDir, "src"), { recursive: true });
    await fs.writeFile(path.join(tmpDir, "src/app.js"), 'export function greet() {\n  return "hello";\n}\n');
    await fs.writeFile(path.join(tmpDir, "src/dup.js"), "const x = 1;\nconst x = 1;\n");
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("rejects directory traversal, absolute paths, and forbidden paths", () => {
    expect(() => validateTargetPath("../outside.js")).toThrow(/traversal/i);
    expect(() => validateTargetPath("src/../../secret.txt")).toThrow(/traversal/i);
    expect(() => validateTargetPath("/etc/passwd")).toThrow(/Absolute/i);
    expect(() => validateTargetPath("C:\\Windows\\system32\\hosts")).toThrow(/Absolute/i);
    expect(() => validateTargetPath(".env")).toThrow(/forbidden/i);
    expect(() => validateTargetPath(".env.production")).toThrow(/forbidden/i);
    expect(() => validateTargetPath(".github/workflows/deploy.yml")).toThrow(/protected/i);
    expect(() => validateTargetPath(".git/config")).toThrow(/forbidden/i);
    expect(() => validateTargetPath("package-lock.json")).toThrow(/Lockfile/i);
    expect(() => validateTargetPath("assets/logo.png")).toThrow(/Binary/i);
    expect(validateTargetPath("package-lock.json", { allowLockfileChanges: true })).toBe("package-lock.json");
  });

  it("validates @autodev/contracts patchSchema and rejects malformed JSON or operations", async () => {
    await expect(parsePatchOperations({ patch: "", summary: "ok" })).rejects.toMatchObject({
      code: ErrorCodes.INVALID_PATCH,
    });
    await expect(parsePatchOperations({ patch: "{bad json", summary: "ok" })).rejects.toMatchObject({
      code: ErrorCodes.INVALID_PATCH,
    });
    await expect(
      parsePatchOperations({ operations: [{ action: "delete", path: "src/app.js" }] }),
    ).rejects.toMatchObject({ code: ErrorCodes.INVALID_PATCH });
  });

  it("rejects ambiguous search-and-replace and non-matching searches", async () => {
    await expect(
      validateAndPreparePatch({
        workspaceDir: tmpDir,
        patchInput: {
          operations: [{ action: "edit", path: "src/dup.js", search: "const x = 1;", replace: "const x = 2;" }],
        },
      }),
    ).rejects.toThrow(/Ambiguous/i);

    await expect(
      validateAndPreparePatch({
        workspaceDir: tmpDir,
        patchInput: {
          operations: [{ action: "edit", path: "src/app.js", search: "doesNotExist()", replace: "x()" }],
        },
      }),
    ).rejects.toThrow(/not found/i);
  });

  it("prevents create from overwriting an existing file", async () => {
    await expect(
      validateAndPreparePatch({
        workspaceDir: tmpDir,
        patchInput: {
          operations: [{ action: "create", path: "src/app.js", content: "// overwritten" }],
        },
      }),
    ).rejects.toThrow(/already exists/i);
  });

  it("enforces max changed files and max changed lines limits", async () => {
    await expect(
      validateAndPreparePatch({
        workspaceDir: tmpDir,
        maxChangedFiles: 1,
        patchInput: {
          operations: [
            { action: "create", path: "src/a.js", content: "export const a = 1;\n" },
            { action: "create", path: "src/b.js", content: "export const b = 2;\n" },
          ],
        },
      }),
    ).rejects.toThrow(/exceeding limit of 1/);

    await expect(
      validateAndPreparePatch({
        workspaceDir: tmpDir,
        maxChangedLines: 2,
        patchInput: {
          operations: [{ action: "create", path: "src/many.js", content: "1\n2\n3\n4\n5\n" }],
        },
      }),
    ).rejects.toThrow(/exceeding limit of 2/);
  });

  it("rejects symlink workspace escapes", async () => {
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), "autodev-outside-"));
    try {
      const linkPath = path.join(tmpDir, "escape-link");
      let symlinkCreated = false;
      try {
        await fs.symlink(outsideDir, linkPath, "dir");
        symlinkCreated = true;
      } catch {
        // On Windows without Developer Mode, dir symlinks may require elevation; try junction
        try {
          await fs.symlink(outsideDir, linkPath, "junction");
          symlinkCreated = true;
        } catch {
          symlinkCreated = false;
        }
      }

      if (symlinkCreated) {
        await expect(
          validateAndPreparePatch({
            workspaceDir: tmpDir,
            patchInput: {
              operations: [{ action: "create", path: "escape-link/pwned.js", content: "bad" }],
            },
          }),
        ).rejects.toMatchObject({ code: ErrorCodes.INVALID_PATCH });
      }
    } finally {
      await fs.rm(outsideDir, { recursive: true, force: true });
    }
  });

  it("supports create, replace, and edit operations atomically and records diff", async () => {
    const patchPayload = {
      patch: JSON.stringify({
        operations: [
          { action: "create", path: "src/newUtil.js", content: "export const add = (a, b) => a + b;\n" },
          { action: "edit", path: "src/app.js", search: 'return "hello";', replace: 'return "world";' },
          { action: "replace", path: "src/dup.js", content: "export const single = true;\n" },
        ],
      }),
      summary: "Create util, edit app, replace dup",
    };

    const result = await validateAndApplyPatch({
      workspaceDir: tmpDir,
      patchInput: patchPayload,
    });

    expect(result.changedFiles).toHaveLength(3);
    expect(result.diff).toContain("src/newUtil.js");
    expect(await fs.readFile(path.join(tmpDir, "src/newUtil.js"), "utf8")).toContain("a + b");
    expect(await fs.readFile(path.join(tmpDir, "src/app.js"), "utf8")).toContain('"world"');
    expect(await fs.readFile(path.join(tmpDir, "src/dup.js"), "utf8")).toBe("export const single = true;\n");
  });

  it("rolls back all changes if an atomic write fails midway", async () => {
    const prepared = await validateAndPreparePatch({
      workspaceDir: tmpDir,
      patchInput: {
        operations: [
          { action: "edit", path: "src/app.js", search: 'return "hello";', replace: 'return "updated";' },
          { action: "create", path: "src/created.js", content: "export const ok = 1;\n" },
        ],
      },
    });

    // Sabotage second write target by making it an existing directory so writeFile fails
    await fs.mkdir(path.join(tmpDir, "src/created.js"), { recursive: true });

    await expect(applyPreparedPatch({ prepared })).rejects.toMatchObject({
      code: ErrorCodes.PATCH_APPLY_ERROR,
    });

    const appContent = await fs.readFile(path.join(tmpDir, "src/app.js"), "utf8");
    expect(appContent).toContain('"hello"');
  });

  it("verifies expectedHash on replace and blocks project forbiddenPaths", async () => {
    const { createHash } = await import("node:crypto");
    const dupContent = await fs.readFile(path.join(tmpDir, "src/dup.js"), "utf8");
    const goodHash = createHash("sha256").update(dupContent, "utf8").digest("hex");
    const badHash = "0".repeat(64);

    await expect(
      validateAndPreparePatch({
        workspaceDir: tmpDir,
        patchInput: {
          summary: "Wrong hash",
          operations: [{ action: "replace", path: "src/dup.js", content: "export const x = 2;\n", expectedHash: badHash }],
        },
      }),
    ).rejects.toThrow(/Hash mismatch/i);

    await expect(
      validateAndPreparePatch({
        workspaceDir: tmpDir,
        forbiddenPaths: ["src/dup.js"],
        patchInput: {
          summary: "Forbidden path",
          operations: [{ action: "replace", path: "src/dup.js", content: "export const x = 2;\n", expectedHash: goodHash }],
        },
      }),
    ).rejects.toThrow(/forbidden/i);

    const prepared = await validateAndPreparePatch({
      workspaceDir: tmpDir,
      patchInput: {
        summary: "Valid hash replace",
        operations: [{ action: "replace", path: "src/dup.js", content: "export const x = 2;\n", expectedHash: goodHash }],
      },
    });
    expect(prepared.changedFiles).toHaveLength(1);
  });
});
