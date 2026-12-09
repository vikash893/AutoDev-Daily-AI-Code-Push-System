import { readdir, readFile, lstat } from "node:fs/promises";
import path from "node:path";
import { estimateTokens } from "../utils/costCalculator.js";
import { redact } from "../utils/redact.js";

const IGNORED_DIRECTORIES = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  "vendor",
  "target",
]);
const SECRET_PATH =
  /(^|\/)(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|.*(?:secret|credential|private[-_]?key).*)$/i;
const DEFAULT_CONTEXT_FILES = [
  "README.md",
  "package.json",
  "CONTRIBUTING.md",
  "AGENTS.md",
  "CLAUDE.md",
  "tsconfig.json",
  "jsconfig.json",
  ".editorconfig",
  ".prettierrc",
  ".prettierrc.json",
  "eslint.config.js",
  ".eslintrc.json",
];
const SOURCE_EXTENSION =
  /\.(?:c|cc|cpp|cs|css|go|h|html|java|js|jsx|mjs|py|rb|rs|sh|sql|svelte|ts|tsx|vue|yaml|yml)$/i;

async function walk(root, relative = "", result = []) {
  const entries = await readdir(path.join(root, relative), {
    withFileTypes: true,
  });
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    if (result.length >= 2000) break;
    const relativePath = path.posix.join(
      relative.replace(/\\/g, "/"),
      entry.name,
    );
    if (SECRET_PATH.test(relativePath)) continue;
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORIES.has(entry.name)) {
        await walk(root, relativePath, result);
      }
    } else if (entry.isFile() && !entry.isSymbolicLink()) {
      result.push(relativePath);
    }
  }
  return result;
}

function rankFile(file, hints) {
  const normalized = file.toLowerCase();
  const hintIndex = hints.findIndex(
    (hint) => normalized === String(hint).replace(/\\/g, "/").toLowerCase(),
  );
  if (hintIndex >= 0) return 1000 - hintIndex;
  const defaultIndex = DEFAULT_CONTEXT_FILES.findIndex(
    (candidate) => normalized === candidate.toLowerCase(),
  );
  if (defaultIndex >= 0) return 800 - defaultIndex;
  const basename = path.posix.basename(normalized);
  if (
    basename === "agents.md" ||
    basename === "claude.md" ||
    basename === "contributing.md" ||
    basename === "copilot-instructions.md" ||
    basename === "instructions.md"
  ) {
    return 750;
  }
  if (basename === "package.json") return 650;
  if (normalized.startsWith("src/") && SOURCE_EXTENSION.test(normalized))
    return 500;
  if (SOURCE_EXTENSION.test(normalized)) return 300;
  return -1;
}

async function readSafeFile(root, relativePath, maxBytes = 200000) {
  const segments = relativePath.split("/");
  let current = root;
  let finalStats;
  for (const segment of segments) {
    current = path.join(current, segment);
    const stats = await lstat(current);
    if (stats.isSymbolicLink())
      throw new Error(`Context file is a symlink: ${relativePath}`);
    finalStats = stats;
  }
  if (!finalStats?.isFile()) {
    throw new Error(`Context path is not a regular file: ${relativePath}`);
  }
  if (finalStats.size > maxBytes) {
    const error = new Error(`Context file exceeds ${maxBytes} bytes`);
    error.code = "CONTEXT_FILE_TOO_LARGE";
    throw error;
  }
  const content = await readFile(current, "utf8");
  return redact(content);
}

function mergeDependencies(result, packageJson) {
  for (const [section, packages] of Object.entries({
    dependencies: packageJson?.dependencies,
    devDependencies: packageJson?.devDependencies,
  })) {
    if (packages && typeof packages === "object") {
      Object.assign(result[section], packages);
    }
  }
}

function extractConventions(contextFiles) {
  const conventionFiles = new Set([
    ".editorconfig",
    ".prettierrc",
    ".prettierrc.json",
    "eslint.config.js",
    ".eslintrc.json",
  ]);
  return contextFiles
    .filter(({ path: file }) => {
      const basename = path.posix.basename(file).toLowerCase();
      return (
        conventionFiles.has(file) ||
        [
          "agents.md",
          "claude.md",
          "contributing.md",
          "copilot-instructions.md",
          "instructions.md",
        ].includes(basename)
      );
    })
    .map(({ path: file, content }) => `${file}:\n${content}`)
    .join("\n\n");
}

export async function buildContext(repositoryPath, task, options = {}) {
  const maxTokens = options.maxTokens || 6000;
  const maxCharacters = maxTokens * 4;
  const allPaths = await walk(repositoryPath);
  const hints = Array.isArray(task.fileHints) ? task.fileHints : [];
  const rankedPaths = allPaths
    .map((file) => ({ file, rank: rankFile(file, hints) }))
    .sort(
      (left, right) =>
        right.rank - left.rank || left.file.localeCompare(right.file),
    );
  const repoTree = [];
  let treeCharacters = 0;
  for (const { file } of rankedPaths) {
    if (treeCharacters + file.length + 1 > maxCharacters * 0.25) break;
    repoTree.push(file);
    treeCharacters += file.length + 1;
  }
  repoTree.sort();
  const candidates = rankedPaths.filter(({ rank }) => rank >= 0);

  const contextFiles = [];
  const warnings = [];
  let usedCharacters = treeCharacters;
  for (const { file } of candidates) {
    if (contextFiles.length >= (options.maxFiles || 40)) break;
    let content;
    try {
      content = await readSafeFile(repositoryPath, file);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      if (error.code === "CONTEXT_FILE_TOO_LARGE") {
        warnings.push(`${file} exceeded the per-file context size limit`);
        continue;
      }
      throw error;
    }
    const remaining = maxCharacters - usedCharacters;
    if (remaining <= 0) break;
    const clipped = content.slice(0, remaining);
    contextFiles.push({ path: file, content: clipped });
    usedCharacters += clipped.length;
  }

  const dependencies = { dependencies: {}, devDependencies: {} };
  const packagePaths = new Set(
    contextFiles
      .map(({ path: file }) => file)
      .filter((file) => path.posix.basename(file) === "package.json"),
  );
  if (allPaths.includes("package.json")) packagePaths.add("package.json");
  for (const packagePath of packagePaths) {
    let manifest;
    try {
      manifest = await readSafeFile(repositoryPath, packagePath, 100000);
    } catch (error) {
      if (error.code === "CONTEXT_FILE_TOO_LARGE") {
        warnings.push(
          `${packagePath} exceeded the dependency-analysis size limit`,
        );
        continue;
      }
      throw error;
    }
    try {
      mergeDependencies(dependencies, JSON.parse(manifest));
    } catch (error) {
      warnings.push(`${packagePath} could not be parsed: ${error.message}`);
    }
  }

  const context = {
    repoTree,
    contextFiles,
    conventions: extractConventions(contextFiles),
    dependencies,
    warnings,
  };
  while (estimateTokens(JSON.stringify(context)) > maxTokens) {
    const lastFile = contextFiles.at(-1);
    if (lastFile && lastFile.content.length > 512) {
      lastFile.content = lastFile.content.slice(
        0,
        Math.floor(lastFile.content.length / 2),
      );
    } else if (contextFiles.length) {
      contextFiles.pop();
    } else if (repoTree.length) {
      repoTree.pop();
    } else {
      throw new Error(
        "Unable to fit repository context within the configured token limit",
      );
    }
    context.conventions = extractConventions(contextFiles);
  }
  return { ...context, tokenEstimate: estimateTokens(JSON.stringify(context)) };
}
