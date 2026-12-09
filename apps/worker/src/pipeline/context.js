import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { scanTextForSecrets } from "../safety/secretScan.js";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "__pycache__",
  ".venv",
  "venv",
]);

const BINARY_OR_IGNORED_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".svg",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".wasm",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".mp4",
  ".mp3",
  ".sqlite",
  ".db",
]);

const SENSITIVE_FILENAMES = new Set([
  ".env",
  ".env.local",
  ".env.development",
  ".env.production",
  ".env.test",
  "id_rsa",
  "id_ed25519",
  ".npmrc",
  ".pypirc",
]);

const SENSITIVE_EXTS = new Set([".pem", ".key", ".p12", ".pfx", ".jks", ".keystore"]);

const LOCKFILES = new Set(["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb"]);

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "when",
  "where",
  "what",
  "should",
  "must",
  "will",
  "have",
  "been",
  "make",
  "add",
  "fix",
  "update",
  "create",
  "implement",
  "feature",
  "task",
  "file",
  "code",
]);

export function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

function isSensitivePath(relPath) {
  const normalized = relPath.replace(/\\/g, "/");
  const base = path.posix.basename(normalized).toLowerCase();
  if (SENSITIVE_FILENAMES.has(base) || (base.startsWith(".env.") && base !== ".env.example")) {
    return true;
  }
  const ext = path.posix.extname(base);
  return SENSITIVE_EXTS.has(ext);
}

function isExcludedContentFile(relPath) {
  const normalized = relPath.replace(/\\/g, "/");
  const base = path.posix.basename(normalized).toLowerCase();
  if (isSensitivePath(normalized)) return true;
  if (LOCKFILES.has(base)) return true;
  const ext = path.posix.extname(base);
  return BINARY_OR_IGNORED_EXTS.has(ext);
}

/**
 * Extracts search keywords from task title and description.
 * @param {object} task
 */
export function extractKeywords(task = {}) {
  const text = `${task.title || ""} ${task.description || ""}`.toLowerCase();
  const tokens = text
    .split(/[^a-z0-9_.-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  return Array.from(new Set(tokens));
}

/**
 * Extracts explicit file hints from task fields and description text.
 * @param {object} task
 */
export function extractFileHints(task = {}) {
  const hints = new Set();
  const explicit = [
    ...(task.filesHint || []),
    ...(task.fileHints || []),
    ...(task.files || []),
    ...(task.targetFiles || []),
  ];
  for (const item of explicit) {
    if (typeof item === "string" && item.trim()) {
      hints.add(item.trim().replace(/\\/g, "/").replace(/^\.\//, ""));
    }
  }

  const desc = `${task.title || ""}\n${task.description || ""}`;
  const pathMatches = desc.match(/\b(?:[a-zA-Z0-9_.-]+\/)+[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]+\b/g) || [];
  for (const match of pathMatches) {
    hints.add(match.replace(/^\.\//, ""));
  }
  return hints;
}

/**
 * Recursively collects repository files while skipping ignored directories and binary/secret files.
 * @param {string} workspaceDir
 * @param {number} [maxTreeEntries=500]
 */
async function walkRepository(workspaceDir, maxTreeEntries = 500) {
  const repoTree = [];

  async function walk(currentDir, relDir) {
    if (repoTree.length >= maxTreeEntries) return;
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (repoTree.length >= maxTreeEntries) break;
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        await walk(path.join(currentDir, entry.name), relPath);
      } else if (entry.isFile()) {
        if (isSensitivePath(relPath)) continue;
        repoTree.push(relPath);
      }
    }
  }

  await walk(workspaceDir, "");
  return repoTree;
}

/**
 * Infers project coding conventions from package.json, lint/format configs, and sample files.
 */
function detectConventions({ repoTree, packageJson, sampleFiles }) {
  const notes = [];
  if (packageJson?.type === "module") {
    notes.push("JavaScript ES Modules (\"type\": \"module\")");
  } else if (packageJson) {
    notes.push("CommonJS or default Node module resolution");
  }

  if (repoTree.some((p) => p.endsWith("tsconfig.json"))) {
    notes.push("TypeScript project");
  }
  if (repoTree.some((p) => p.includes("eslint"))) {
    notes.push("ESLint configured");
  }
  if (repoTree.some((p) => p.includes("prettier"))) {
    notes.push("Prettier configured");
  }

  const scripts = packageJson?.scripts || {};
  if (scripts.test) notes.push(`Test script: "${scripts.test}"`);
  if (scripts.lint) notes.push(`Lint script: "${scripts.lint}"`);
  if (scripts.build) notes.push(`Build script: "${scripts.build}"`);

  let doubleQuotes = 0;
  let singleQuotes = 0;
  let semicolons = 0;
  let noSemicolons = 0;

  for (const sample of sampleFiles) {
    const lines = sample.split(/\r?\n/).slice(0, 60);
    for (const line of lines) {
      if (line.includes('"')) doubleQuotes += 1;
      if (line.includes("'")) singleQuotes += 1;
      const trimmed = line.trim();
      if (trimmed.length > 0 && !trimmed.startsWith("//") && !trimmed.startsWith("*")) {
        if (trimmed.endsWith(";")) semicolons += 1;
        else if (/^[a-zA-Z0-9_)'"\]]/.test(trimmed)) noSemicolons += 1;
      }
    }
  }

  if (doubleQuotes > singleQuotes) notes.push("Prefers double quotes");
  else if (singleQuotes > doubleQuotes) notes.push("Prefers single quotes");

  if (semicolons > noSemicolons) notes.push("Uses semicolons");

  return notes.join("; ") || "Standard Node.js / JavaScript conventions";
}

function scoreFile(relPath, content, { fileHints, keywords }) {
  let score = 0;
  const lowerPath = relPath.toLowerCase();

  if (fileHints.has(relPath)) score += 100;
  for (const hint of fileHints) {
    if (relPath.endsWith(hint) || hint.endsWith(relPath)) {
      score += 60;
    }
  }

  if (relPath === "package.json") score += 80;
  if (lowerPath === "readme.md") score += 50;
  if (/^src\/(index|app|server|main|runner)\.(js|ts|jsx|tsx)$/.test(lowerPath)) score += 35;

  for (const kw of keywords) {
    if (lowerPath.includes(kw)) score += 25;
    if (content && content.toLowerCase().includes(kw)) score += 8;
  }

  if (lowerPath.startsWith("src/")) score += 10;
  if (lowerPath.includes("test")) score += 5;

  return score;
}

function truncateToBudget(text, maxChars) {
  if (text.length <= maxChars) return { content: text, truncated: false };
  const marker = "\n... [TRUNCATED FOR TOKEN BUDGET] ...\n";
  const keep = Math.max(0, maxChars - marker.length);
  return {
    content: `${text.slice(0, keep)}${marker}`,
    truncated: true,
  };
}

/**
 * Analyzes the cloned repository and builds a budgeted, secret-free context payload for the AI service.
 *
 * @param {object} params
 * @param {string} params.workspaceDir
 * @param {object} [params.task={}]
 * @param {number} [params.maxFiles=30]
 * @param {number} [params.maxFileBytes=32768]
 * @param {number} [params.tokenBudget=6000]
 * @param {object} [params.logger]
 */
export async function buildRepositoryContext({
  workspaceDir,
  task = {},
  maxFiles = 30,
  maxFileBytes = 32_768,
  tokenBudget = 6000,
  logger,
}) {
  const repoTree = await walkRepository(workspaceDir);
  const fileHints = extractFileHints(task);
  const keywords = extractKeywords(task);

  let packageJson = null;
  const pkgPath = path.join(workspaceDir, "package.json");
  try {
    const pkgRaw = await fs.readFile(pkgPath, "utf8");
    packageJson = JSON.parse(pkgRaw);
  } catch {
    packageJson = null;
  }

  let readme = null;
  const readmeEntry = repoTree.find((p) => p.toLowerCase() === "readme.md");
  if (readmeEntry) {
    try {
      const rawReadme = await fs.readFile(path.join(workspaceDir, readmeEntry), "utf8");
      readme = rawReadme.slice(0, 4000);
    } catch {
      readme = null;
    }
  }

  const candidates = [];
  const excludedFiles = [];

  for (const relPath of repoTree) {
    if (isExcludedContentFile(relPath)) {
      excludedFiles.push({ path: relPath, reason: "EXCLUDED_TYPE_OR_SECRET" });
      continue;
    }

    const fullPath = path.join(workspaceDir, relPath);
    let stat;
    try {
      stat = await fs.stat(fullPath);
    } catch {
      continue;
    }

    if (stat.size > maxFileBytes * 4) {
      excludedFiles.push({ path: relPath, reason: "EXCEEDS_HARD_SIZE_LIMIT" });
      continue;
    }

    let rawContent;
    try {
      const buf = await fs.readFile(fullPath);
      if (buf.includes(0)) {
        excludedFiles.push({ path: relPath, reason: "BINARY_FILE" });
        continue;
      }
      rawContent = buf.toString("utf8");
    } catch {
      continue;
    }

    // Secret exclusion: never pass files containing secrets to AI context
    const secretFindings = scanTextForSecrets(rawContent, relPath);
    if (secretFindings.length > 0) {
      excludedFiles.push({ path: relPath, reason: "SECRET_EXCLUDED" });
      continue;
    }

    const sha256 = createHash("sha256").update(rawContent, "utf8").digest("hex");
    const clipped = rawContent.length > maxFileBytes ? truncateToBudget(rawContent, maxFileBytes).content : rawContent;
    const score = scoreFile(relPath, clipped, { fileHints, keywords });
    candidates.push({
      path: relPath,
      content: clipped,
      sha256,
      score,
      sizeBytes: stat.size,
    });
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.path.localeCompare(b.path);
  });

  const contextFiles = [];
  let usedTokens = estimateTokens(JSON.stringify(repoTree));

  for (const candidate of candidates) {
    if (contextFiles.length >= maxFiles) break;
    if (usedTokens >= tokenBudget) break;

    const remainingTokens = tokenBudget - usedTokens;
    const headerTokens = estimateTokens(candidate.path) + 8;
    if (remainingTokens <= headerTokens + 20) break;

    const maxCharsForFile = (remainingTokens - headerTokens) * 4;
    const { content, truncated } = truncateToBudget(candidate.content, maxCharsForFile);
    const fileTokens = estimateTokens(content) + headerTokens;

    contextFiles.push({
      path: candidate.path,
      content,
      sha256: candidate.sha256,
      truncated,
    });
    usedTokens += fileTokens;
  }

  const conventions = detectConventions({
    repoTree,
    packageJson,
    sampleFiles: contextFiles.slice(0, 5).map((f) => f.content),
  });

  const dependencies = {
    dependencies: packageJson?.dependencies || {},
    devDependencies: packageJson?.devDependencies || {},
  };

  const selectedPaths = contextFiles.map((f) => f.path);

  logger?.info("Repository context built", {
    totalTreeFiles: repoTree.length,
    selectedFileCount: selectedPaths.length,
    selectedPaths,
    excludedCount: excludedFiles.length,
    estimatedTokens: usedTokens,
    tokenBudget,
  });

  return {
    repoTree,
    packageJson,
    dependencies,
    readme,
    conventions,
    contextFiles,
    selectedPaths,
    excludedFiles,
    estimatedTokens: usedTokens,
  };
}
