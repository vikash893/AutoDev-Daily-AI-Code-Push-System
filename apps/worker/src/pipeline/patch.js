import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { patchSchema } from "@autodev/contracts/patch.schema";
import { ErrorCodes, WorkerError } from "../errors.js";
import { assertNoSecrets } from "../safety/secretScan.js";

const LOCKFILE_NAMES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "npm-shrinkwrap.json",
]);

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".7z",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".wasm",
  ".bin",
  ".class",
  ".jar",
  ".pyc",
  ".sqlite",
  ".db",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".mp3",
  ".mp4",
]);

const SECRET_EXTENSIONS = new Set([".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".crt", ".der"]);

const operationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    path: z.string().min(1),
    content: z.string(),
  }),
  z.object({
    action: z.literal("replace"),
    path: z.string().min(1),
    content: z.string(),
    expectedHash: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  }),
  z.object({
    action: z.literal("edit"),
    path: z.string().min(1),
    search: z.string().min(1),
    replace: z.string(),
  }),
]);

/**
 * Normalizes and validates a patch target path against traversal, absolute paths, and forbidden targets.
 * @param {string} rawPath
 * @param {{ allowLockfileChanges?: boolean }} [options]
 * @returns {string} POSIX-style relative path
 */
export function validateTargetPath(rawPath, options = {}) {
  if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, "Patch operation path must be a non-empty string");
  }

  if (rawPath.includes("\0")) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, "Null byte in patch path is forbidden");
  }

  const trimmed = rawPath.trim();

  // Reject Windows drive letters, UNC paths, home expansion, and POSIX absolute paths
  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    trimmed.startsWith("~") ||
    /^[a-zA-Z]:/.test(trimmed) ||
    path.isAbsolute(trimmed)
  ) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Absolute path is forbidden in patch: "${trimmed}"`);
  }

  const slashNormalized = trimmed.replace(/\\/g, "/");
  const segments = slashNormalized.split("/").filter((s) => s.length > 0);

  if (segments.length === 0) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Invalid empty path: "${trimmed}"`);
  }

  for (const seg of segments) {
    if (seg === "." || seg === "..") {
      throw new WorkerError(ErrorCodes.INVALID_PATCH, `Directory traversal segment "${seg}" is forbidden in path: "${trimmed}"`);
    }
  }

  const cleanRel = segments.join("/");
  const lower = cleanRel.toLowerCase();
  const baseName = segments[segments.length - 1].toLowerCase();

  if (segments[0] === ".git" || segments.includes(".git")) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Forbidden modification of .git path: "${cleanRel}"`);
  }

  if (segments[0] === "node_modules" || segments.includes("node_modules")) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Forbidden modification of node_modules path: "${cleanRel}"`);
  }

  if (lower === ".github/workflows" || lower.startsWith(".github/workflows/")) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Modification of .github/workflows is protected: "${cleanRel}"`);
  }

  if (
    baseName === ".env" ||
    (baseName.startsWith(".env.") && baseName !== ".env.example") ||
    baseName === ".npmrc" ||
    baseName === ".pypirc" ||
    baseName.startsWith("id_rsa") ||
    baseName.startsWith("id_ed25519")
  ) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Modification of secret/env file is forbidden: "${cleanRel}"`);
  }

  const ext = path.posix.extname(baseName);
  if (SECRET_EXTENSIONS.has(ext)) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Modification of key/certificate file is forbidden: "${cleanRel}"`);
  }

  if (BINARY_EXTENSIONS.has(ext)) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Binary file operation is forbidden: "${cleanRel}"`);
  }

  if (!options.allowLockfileChanges && LOCKFILE_NAMES.has(baseName)) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Lockfile modification is forbidden unless explicitly allowed: "${cleanRel}"`);
  }

  if (Array.isArray(options.forbiddenPaths) && options.forbiddenPaths.length > 0) {
    for (const pattern of options.forbiddenPaths) {
      const normalizedPattern = String(pattern || "")
        .trim()
        .replace(/\\/g, "/")
        .replace(/^\.\//, "")
        .replace(/\/+$/, "");
      if (!normalizedPattern) continue;
      if (cleanRel === normalizedPattern || cleanRel.startsWith(`${normalizedPattern}/`)) {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, `Modification of project-forbidden path is blocked: "${cleanRel}"`);
      }
    }
  }

  return cleanRel;
}

/**
 * Resolves target path inside workspaceDir and verifies no symlink escapes the workspace root.
 * Checks every existing path component along the chain using lstat/realpath.
 *
 * @param {string} workspaceDir
 * @param {string} cleanRelPath
 */
export async function resolveSafeWorkspaceFile(workspaceDir, cleanRelPath) {
  const realWorkspaceRoot = await fs.realpath(workspaceDir);
  const segments = cleanRelPath.split("/");

  let current = realWorkspaceRoot;
  for (let i = 0; i < segments.length; i++) {
    current = path.join(current, segments[i]);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) {
        const linkTargetReal = await fs.realpath(current);
        const relCheck = path.relative(realWorkspaceRoot, linkTargetReal);
        if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
          throw new WorkerError(
            ErrorCodes.INVALID_PATCH,
            `Symlink escape detected for path "${cleanRelPath}"`,
          );
        }
        // Even internal symlinks are rejected for patch writes to prevent TOCTOU/target confusion
        throw new WorkerError(
          ErrorCodes.INVALID_PATCH,
          `Modifying or traversing through symlink "${cleanRelPath}" is forbidden`,
        );
      }
    } catch (err) {
      if (err instanceof WorkerError) throw err;
      if (err?.code === "ENOENT") {
        // Non-existent suffix; verify nearest existing parent resolves inside realWorkspaceRoot
        const parentReal = await fs.realpath(path.dirname(current));
        const parentRel = path.relative(realWorkspaceRoot, parentReal);
        if (parentRel.startsWith("..") || path.isAbsolute(parentRel)) {
          throw new WorkerError(ErrorCodes.INVALID_PATCH, `Path escapes workspace via parent symlink: "${cleanRelPath}"`);
        }
        break;
      }
      throw err;
    }
  }

  const finalPath = path.resolve(realWorkspaceRoot, ...segments);
  const rel = path.relative(realWorkspaceRoot, finalPath);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, `Resolved path escapes workspace: "${cleanRelPath}"`);
  }

  return finalPath;
}

/**
 * Parses a unified diff string into validated file operations / hunks.
 * Supports new files (`--- /dev/null`), deleted? (rejected unless replace), and line-hunk edits.
 */
function parseUnifiedDiffToOperations(diffText, existingReader) {
  if (/GIT binary patch|Binary files .* differ/i.test(diffText)) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, "Binary patches are not allowed");
  }

  const lines = diffText.split(/\r?\n/);
  const fileSections = [];
  let current = null;
  let currentHunk = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("diff --git ")) {
      if (current) fileSections.push(current);
      current = { oldPath: null, newPath: null, hunks: [] };
      currentHunk = null;
      continue;
    }
    if (line.startsWith("--- ")) {
      if (!current) current = { oldPath: null, newPath: null, hunks: [] };
      current.oldPath = line.slice(4).trim().replace(/^a\//, "");
      continue;
    }
    if (line.startsWith("+++ ")) {
      if (!current) current = { oldPath: null, newPath: null, hunks: [] };
      current.newPath = line.slice(4).trim().replace(/^b\//, "");
      continue;
    }
    const hunkHeader = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunkHeader && current) {
      currentHunk = {
        oldStart: Number(hunkHeader[1]),
        oldCount: Number(hunkHeader[2] ?? "1"),
        newStart: Number(hunkHeader[3]),
        newCount: Number(hunkHeader[4] ?? "1"),
        lines: [],
      };
      current.hunks.push(currentHunk);
      continue;
    }
    if (currentHunk) {
      if (line.startsWith("+") || line.startsWith("-") || line.startsWith(" ")) {
        currentHunk.lines.push(line);
      } else if (line.startsWith("\\ No newline at end of file")) {
        continue;
      }
    }
  }

  if (current) fileSections.push(current);
  if (fileSections.length === 0) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, "Malformed or empty unified diff patch");
  }

  return async () => {
    const ops = [];
    for (const section of fileSections) {
      if (!section.newPath || section.newPath === "/dev/null") {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, "File deletion or missing target path in diff is not supported");
      }
      if (section.hunks.length === 0) {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, `Diff section for "${section.newPath}" has no hunks`);
      }

      if (section.oldPath === "/dev/null") {
        const createdLines = [];
        for (const hunk of section.hunks) {
          for (const l of hunk.lines) {
            if (!l.startsWith("+")) {
              throw new WorkerError(ErrorCodes.INVALID_PATCH, `Invalid line in new-file diff for "${section.newPath}"`);
            }
            createdLines.push(l.slice(1));
          }
        }
        ops.push({
          action: "create",
          path: section.newPath,
          content: createdLines.join("\n") + (createdLines.length > 0 ? "\n" : ""),
        });
      } else {
        const existingContent = await existingReader(section.newPath);
        if (existingContent === null) {
          throw new WorkerError(ErrorCodes.INVALID_PATCH, `Target file does not exist for diff edit: "${section.newPath}"`);
        }
        for (const hunk of section.hunks) {
          const searchLines = [];
          const replaceLines = [];
          for (const l of hunk.lines) {
            if (l.startsWith(" ")) {
              searchLines.push(l.slice(1));
              replaceLines.push(l.slice(1));
            } else if (l.startsWith("-")) {
              searchLines.push(l.slice(1));
            } else if (l.startsWith("+")) {
              replaceLines.push(l.slice(1));
            }
          }
          ops.push({
            action: "edit",
            path: section.newPath,
            search: searchLines.join("\n"),
            replace: replaceLines.join("\n"),
          });
        }
      }
    }
    return ops;
  };
}

/**
 * Parses patch input (either `{ operations }`, `{ patch, summary }` JSON, or unified diff)
 * into a normalized list of validated operations.
 * @param {object | string} patchInput
 * @param {(relPath: string) => Promise<string | null>} [existingReader]
 */
export async function parsePatchOperations(patchInput, existingReader) {
  if (!patchInput) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, "Patch payload is empty");
  }

  // Validate against @autodev/contracts/patch.schema when { operations, summary } shape is supplied
  if (typeof patchInput === "object" && Array.isArray(patchInput.operations) && typeof patchInput.summary === "string") {
    const check = patchSchema.safeParse({ operations: patchInput.operations, summary: patchInput.summary });
    if (!check.success) {
      throw new WorkerError(ErrorCodes.INVALID_PATCH, `Patch failed schema validation: ${check.error.message}`, {
        details: { issues: check.error.issues },
      });
    }
  }

  let rawOps = null;
  if (typeof patchInput === "object" && Array.isArray(patchInput.operations)) {
    rawOps = patchInput.operations;
  } else {
    const rawString = typeof patchInput === "string" ? patchInput : patchInput.patch;
    if (typeof rawString !== "string" || rawString.trim().length === 0) {
      throw new WorkerError(ErrorCodes.INVALID_PATCH, "Patch must contain non-empty patch content or operations array");
    }

    const trimmed = rawString.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      let parsedJson;
      try {
        parsedJson = JSON.parse(trimmed);
      } catch (err) {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, `Malformed JSON patch: ${err.message}`, { cause: err });
      }
      if (Array.isArray(parsedJson)) {
        rawOps = parsedJson;
      } else if (parsedJson && Array.isArray(parsedJson.operations)) {
        rawOps = parsedJson.operations;
      } else {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, "JSON patch must be an operations array or { operations: [...] }");
      }
    } else if (trimmed.includes("--- ") && trimmed.includes("+++ ") && trimmed.includes("@@ ")) {
      if (!existingReader) {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, "Unified diff parsing requires workspace file reader");
      }
      const resolver = parseUnifiedDiffToOperations(trimmed, existingReader);
      rawOps = await resolver();
    } else {
      throw new WorkerError(
        ErrorCodes.INVALID_PATCH,
        "Unrecognized patch format: expected structured operations JSON or unified diff",
      );
    }
  }

  if (!Array.isArray(rawOps) || rawOps.length === 0) {
    throw new WorkerError(ErrorCodes.INVALID_PATCH, "Patch must include at least one operation");
  }

  const validatedOps = [];
  for (let i = 0; i < rawOps.length; i++) {
    const opResult = operationSchema.safeParse(rawOps[i]);
    if (!opResult.success) {
      throw new WorkerError(
        ErrorCodes.INVALID_PATCH,
        `Malformed patch operation at index ${i}: ${opResult.error.message}`,
        { details: { index: i, issues: opResult.error.issues } },
      );
    }
    validatedOps.push(opResult.data);
  }

  return validatedOps;
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}

function countChangedLines(beforeText, afterText) {
  const beforeLines = beforeText === null ? [] : beforeText.split(/\r?\n/);
  const afterLines = afterText.split(/\r?\n/);
  if (beforeText === null) return afterLines.length;

  // Approximate changed lines cleanly using prefix/suffix trimming
  let prefix = 0;
  while (prefix < beforeLines.length && prefix < afterLines.length && beforeLines[prefix] === afterLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const removed = beforeLines.length - prefix - suffix;
  const added = afterLines.length - prefix - suffix;
  return Math.max(removed, added);
}

function buildSimpleUnifiedDiff(relPath, beforeText, afterText) {
  const beforeLabel = beforeText === null ? "/dev/null" : `a/${relPath}`;
  const afterLabel = `b/${relPath}`;
  const beforeLines = beforeText === null ? [] : beforeText.split(/\r?\n/);
  const afterLines = afterText.split(/\r?\n/);
  const header = `--- ${beforeLabel}\n+++ ${afterLabel}\n@@ -1,${beforeLines.length} +1,${afterLines.length} @@`;
  const body = [
    ...beforeLines.map((l) => `-${l}`),
    ...afterLines.map((l) => `+${l}`),
  ].join("\n");
  return `${header}\n${body}`;
}

/**
 * Validates and prepares all patch operations in memory before touching disk.
 * Enforces path safety, symlink safety, ambiguity checks, limits, and secret scanning.
 */
export async function validateAndPreparePatch({
  workspaceDir,
  patchInput,
  maxChangedFiles = 15,
  maxChangedLines = 1000,
  allowLockfileChanges = false,
  forbiddenPaths = [],
}) {
  const safeReader = async (rawRelPath) => {
    const cleanRel = validateTargetPath(rawRelPath, { allowLockfileChanges, forbiddenPaths });
    const fullPath = await resolveSafeWorkspaceFile(workspaceDir, cleanRel);
    try {
      const buf = await fs.readFile(fullPath);
      if (buf.includes(0)) {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, `Target file is binary: "${cleanRel}"`);
      }
      return buf.toString("utf8");
    } catch (err) {
      if (err instanceof WorkerError) throw err;
      if (err?.code === "ENOENT") return null;
      throw err;
    }
  };

  const operations = await parsePatchOperations(patchInput, safeReader);
  const virtualFiles = new Map(); // relPath -> { fullPath, existed, originalContent, currentContent, action }

  for (const op of operations) {
    const cleanRel = validateTargetPath(op.path, { allowLockfileChanges, forbiddenPaths });
    const fullPath = await resolveSafeWorkspaceFile(workspaceDir, cleanRel);

    let entry = virtualFiles.get(cleanRel);
    if (!entry) {
      let existingContent = null;
      let existed = false;
      try {
        const buf = await fs.readFile(fullPath);
        if (buf.includes(0)) {
          throw new WorkerError(ErrorCodes.INVALID_PATCH, `Existing target file is binary: "${cleanRel}"`);
        }
        existingContent = buf.toString("utf8");
        existed = true;
      } catch (err) {
        if (err instanceof WorkerError) throw err;
        if (err?.code !== "ENOENT") throw err;
      }

      entry = {
        relPath: cleanRel,
        fullPath,
        existed,
        originalContent: existingContent,
        currentContent: existingContent,
        actions: [],
      };
      virtualFiles.set(cleanRel, entry);
    }

    if (op.action === "create") {
      if (entry.currentContent !== null) {
        throw new WorkerError(
          ErrorCodes.INVALID_PATCH,
          `Cannot create file "${cleanRel}": file already exists (would overwrite existing file)`,
        );
      }
      if (op.content.includes("\0")) {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, `Binary content rejected in create for "${cleanRel}"`);
      }
      entry.currentContent = op.content;
      entry.actions.push("create");
    } else if (op.action === "replace") {
      if (entry.currentContent === null) {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, `Cannot replace non-existent file "${cleanRel}"`);
      }
      if (op.expectedHash) {
        const actualHash = createHash("sha256").update(entry.currentContent, "utf8").digest("hex");
        if (actualHash.toLowerCase() !== op.expectedHash.toLowerCase()) {
          throw new WorkerError(
            ErrorCodes.INVALID_PATCH,
            `Hash mismatch in replace for "${cleanRel}": expected ${op.expectedHash}, got ${actualHash}`,
            { details: { path: cleanRel, expectedHash: op.expectedHash, actualHash } },
          );
        }
      }
      if (op.content.includes("\0")) {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, `Binary content rejected in replace for "${cleanRel}"`);
      }
      entry.currentContent = op.content;
      entry.actions.push("replace");
    } else if (op.action === "edit") {
      if (entry.currentContent === null) {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, `Cannot edit non-existent file "${cleanRel}"`);
      }
      if (op.replace.includes("\0")) {
        throw new WorkerError(ErrorCodes.INVALID_PATCH, `Binary content rejected in edit for "${cleanRel}"`);
      }

      const matches = countOccurrences(entry.currentContent, op.search);
      if (matches === 0) {
        throw new WorkerError(
          ErrorCodes.INVALID_PATCH,
          `Search block not found in "${cleanRel}"`,
          { details: { path: cleanRel } },
        );
      }
      if (matches > 1) {
        throw new WorkerError(
          ErrorCodes.INVALID_PATCH,
          `Ambiguous search-and-replace in "${cleanRel}": matched ${matches} times (must match exactly once)`,
          { details: { path: cleanRel, matches } },
        );
      }

      entry.currentContent = entry.currentContent.replace(op.search, () => op.replace);
      entry.actions.push("edit");
    }
  }

  if (virtualFiles.size > maxChangedFiles) {
    throw new WorkerError(
      ErrorCodes.INVALID_PATCH,
      `Patch changes ${virtualFiles.size} files, exceeding limit of ${maxChangedFiles}`,
      { details: { changedFiles: virtualFiles.size, maxChangedFiles } },
    );
  }

  let totalChangedLines = 0;
  const changedFiles = [];
  const diffParts = [];

  for (const entry of virtualFiles.values()) {
    const linesChanged = countChangedLines(entry.originalContent, entry.currentContent);
    totalChangedLines += linesChanged;
    changedFiles.push({
      path: entry.relPath,
      existed: entry.existed,
      actions: entry.actions,
      linesChanged,
      content: entry.currentContent,
    });
    diffParts.push(buildSimpleUnifiedDiff(entry.relPath, entry.originalContent, entry.currentContent));
  }

  if (totalChangedLines > maxChangedLines) {
    throw new WorkerError(
      ErrorCodes.INVALID_PATCH,
      `Patch changes ${totalChangedLines} lines, exceeding limit of ${maxChangedLines}`,
      { details: { changedLines: totalChangedLines, maxChangedLines } },
    );
  }

  const diffText = diffParts.join("\n");

  // Run secret scan before approving patch for application
  assertNoSecrets({
    files: changedFiles.map((f) => ({ path: f.path, content: f.content })),
    diff: diffText,
  });

  return {
    operations,
    plannedWrites: Array.from(virtualFiles.values()),
    changedFiles: changedFiles.map(({ path: p, existed, actions, linesChanged }) => ({
      path: p,
      existed,
      actions,
      linesChanged,
    })),
    totalChangedLines,
    diff: diffText,
  };
}

/**
 * Applies a validated patch atomically: rolls back all modified/created files if any write fails.
 * Also records the resulting git diff when git client is provided.
 */
export async function applyPreparedPatch({ prepared, git, logger }) {
  const applied = [];

  try {
    for (const item of prepared.plannedWrites) {
      await fs.mkdir(path.dirname(item.fullPath), { recursive: true });
      await fs.writeFile(item.fullPath, item.currentContent, "utf8");
      applied.push(item);
    }
  } catch (err) {
    // Rollback applied writes in reverse order
    for (let i = applied.length - 1; i >= 0; i--) {
      const item = applied[i];
      try {
        if (item.existed && item.originalContent !== null) {
          await fs.writeFile(item.fullPath, item.originalContent, "utf8");
        } else {
          await fs.rm(item.fullPath, { force: true });
        }
      } catch {
        // Best-effort rollback
      }
    }
    throw new WorkerError(ErrorCodes.PATCH_APPLY_ERROR, `Failed to apply patch atomically: ${err.message}`, {
      retryable: false,
      cause: err,
    });
  }

  let recordedDiff = prepared.diff;
  if (git) {
    try {
      const gitDiff = await git.diff();
      if (gitDiff && gitDiff.trim().length > 0) {
        recordedDiff = `${gitDiff}\n${prepared.plannedWrites.some((w) => !w.existed) ? prepared.diff : ""}`.trim();
      }
    } catch {
      // Fall back to computed diff
    }
  }

  logger?.info("Patch applied successfully", {
    changedFiles: prepared.changedFiles.map((f) => f.path),
    totalChangedLines: prepared.totalChangedLines,
  });

  return {
    changedFiles: prepared.changedFiles,
    totalChangedLines: prepared.totalChangedLines,
    diff: recordedDiff,
  };
}

/**
 * Convenience function that validates and applies a patch in one call.
 */
export async function validateAndApplyPatch(params) {
  const prepared = await validateAndPreparePatch(params);
  return applyPreparedPatch({ prepared, git: params.git, logger: params.logger });
}
