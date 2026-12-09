import { createHash } from "node:crypto";
import { mkdir, lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { patchSchema } from "@autodev/contracts/patch.schema";
import { assertNoSecrets } from "../safety/secretScan.js";

const FORBIDDEN_SEGMENT =
  /^(?:\.git|node_modules|\.env(?:\..*)?|\.ssh|\.aws|\.kube|secrets?|credentials?|private[-_]?key|vendor|dist|build|\.npmrc|\.pypirc|\.netrc|\.git-credentials)$/i;
const FORBIDDEN_FILENAME =
  /(?:^|\/)(?:id_(?:rsa|ed25519)|[^/]*\.(?:pem|p12|pfx|key|keystore))$/i;

function assertSafeRelativePath(filePath) {
  if (
    typeof filePath !== "string" ||
    !filePath ||
    filePath.includes("\0") ||
    filePath.includes("\\") ||
    filePath.startsWith("/") ||
    /^[a-z]:/i.test(filePath)
  ) {
    throw new Error("Patch contains an invalid or absolute file path");
  }
  const segments = filePath.split("/");
  if (
    segments.some(
      (segment) =>
        !segment ||
        segment === "." ||
        segment === ".." ||
        FORBIDDEN_SEGMENT.test(segment),
    ) ||
    FORBIDDEN_FILENAME.test(filePath)
  ) {
    throw new Error(`Patch contains a forbidden file path: ${filePath}`);
  }
  return segments;
}

async function ensureSafeParents(root, segments) {
  let current = root;
  for (const segment of segments.slice(0, -1)) {
    current = path.join(current, segment);
    try {
      const stats = await lstat(current);
      if (stats.isSymbolicLink() || !stats.isDirectory()) {
        throw new Error(`Patch path traverses a non-directory: ${segment}`);
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await mkdir(current);
    }
  }
}

function countLines(content) {
  if (!content) return 0;
  return content.replace(/\r?\n$/, "").split(/\r?\n/).length;
}

function changedLineCount(before, after) {
  const oldLines = before ? before.replace(/\r?\n$/, "").split(/\r?\n/) : [];
  const newLines = after ? after.replace(/\r?\n$/, "").split(/\r?\n/) : [];
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - suffix - 1] ===
      newLines[newLines.length - suffix - 1]
  ) {
    suffix += 1;
  }
  return oldLines.length - prefix - suffix + newLines.length - prefix - suffix;
}

async function readExistingTarget(target, filePath) {
  try {
    const stats = await lstat(target);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new Error(`Patch target is not a regular file: ${filePath}`);
    }
    return await readFile(target, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function applyPatch(repositoryPath, candidate, options = {}) {
  const patch = patchSchema.parse(candidate);
  const maxFiles = options.maxChangedFiles ?? 20;
  const maxLines = options.maxChangedLines ?? 2000;
  const maxBytes = options.maxChangedBytes ?? 2 * 1024 * 1024;
  if (patch.operations.length > maxFiles) {
    throw new Error(`Patch changes more than ${maxFiles} files`);
  }

  const root = path.resolve(repositoryPath);
  const seenPaths = new Set();
  const changes = [];
  let changedLines = 0;
  let changedBytes = 0;

  for (const operation of patch.operations) {
    const segments = assertSafeRelativePath(operation.path);
    const normalized = segments.join("/");
    if (seenPaths.has(normalized)) {
      throw new Error(`Patch contains multiple operations for ${normalized}`);
    }
    seenPaths.add(normalized);

    const target = path.resolve(root, ...segments);
    if (!target.startsWith(`${root}${path.sep}`)) {
      throw new Error(`Patch path escapes the repository: ${operation.path}`);
    }
    await ensureSafeParents(root, segments);
    const current = await readExistingTarget(target, normalized);
    let updated;

    if (operation.action === "create") {
      if (current !== null)
        throw new Error(`Create would overwrite existing file: ${normalized}`);
      updated = operation.content;
    } else if (operation.action === "replace") {
      if (current === null)
        throw new Error(`Replace target does not exist: ${normalized}`);
      const hash = createHash("sha256").update(current).digest("hex");
      if (hash !== operation.expectedHash.toLowerCase()) {
        throw new Error(
          `Replace target changed since context was built: ${normalized}`,
        );
      }
      updated = operation.content;
    } else {
      if (current === null)
        throw new Error(`Edit target does not exist: ${normalized}`);
      const occurrences = current.split(operation.search).length - 1;
      if (occurrences !== 1) {
        throw new Error(
          `Edit search must match exactly once in ${normalized}; found ${occurrences}`,
        );
      }
      updated = current.replace(operation.search, operation.replace);
    }

    if (updated === current) {
      throw new Error(`Patch operation does not change ${normalized}`);
    }
    changedLines +=
      operation.action === "create"
        ? countLines(updated)
        : changedLineCount(current, updated);
    if (changedLines > maxLines) {
      throw new Error(`Patch changes more than ${maxLines} lines`);
    }
    changedBytes += Buffer.byteLength(updated, "utf8");
    if (changedBytes > maxBytes) {
      throw new Error(`Patch changes more than ${maxBytes} bytes`);
    }
    changes.push({ path: normalized, before: current, after: updated });
  }

  assertNoSecrets(
    Object.fromEntries(changes.map(({ path: file, after }) => [file, after])),
  );

  for (const change of changes) {
    const segments = assertSafeRelativePath(change.path);
    const target = path.resolve(root, ...segments);
    const current = await readExistingTarget(target, change.path);
    if (current !== change.before) {
      throw new Error(`Patch target changed while applying: ${change.path}`);
    }
  }

  for (const change of changes) {
    const segments = assertSafeRelativePath(change.path);
    const target = path.resolve(root, ...segments);
    await ensureSafeParents(root, segments);
    await writeFile(target, change.after, {
      encoding: "utf8",
      flag: change.before === null ? "wx" : "w",
    });
  }

  return {
    files: changes.map(({ path: file }) => file),
    changedLines,
  };
}
