import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { scanFilesForSecrets } from "../utils/redact.js";

const FORBIDDEN_PATH_REGEX =
  /(?:^|\/)(?:\.git|\.env(?:\..*)?|\.ssh|\.aws|node_modules|id_rsa|id_ed25519|.*\.(?:pem|key|pfx|p12))$/i;

function runIsolatedNodeCheck(filePath, cwd, timeoutMs = 10000) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    // Stripped environment: ZERO server credentials, tokens, or DB URIs are passed
    const safeEnv = {
      PATH: process.env.PATH || "",
      SystemRoot: process.env.SystemRoot || "",
      NODE_ENV: "test",
      CI: "true",
    };

    const child = spawn(
      process.execPath,
      ["--max-old-space-size=128", "--check", filePath],
      {
        cwd,
        env: safeEnv,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      if (stdout.length < 16000) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 16000) stderr += chunk.toString("utf8");
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: timedOut ? 124 : (code ?? 1),
        stdout,
        stderr,
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        stdout,
        stderr: err.message,
        timedOut: false,
        durationMs: Date.now() - startedAt,
      });
    });
  });
}

function validateBracketAndStringBalance(filePath, content) {
  const stack = [];
  const pairs = { "{": "}", "(": ")", "[": "]" };
  const closers = new Set(["}", ")", "]"]);
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let line = 1;

  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    const next = content[i + 1];
    if (ch === "\n") {
      line += 1;
      inLineComment = false;
      continue;
    }
    if (inLineComment) continue;
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inTemplate) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === "`") {
        inTemplate = false;
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'") {
      // Skip JSX/prose apostrophes heuristic only for .jsx/.tsx when not preceded by operator
      const prev = content[i - 1] || "";
      if (/\.(jsx|tsx)$/i.test(filePath) && /[a-zA-Z]/.test(prev) && /[a-zA-Z]/.test(next || "")) {
        continue;
      }
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }

    if (pairs[ch]) {
      stack.push({ expected: pairs[ch], line });
    } else if (closers.has(ch)) {
      const top = stack.pop();
      if (!top || top.expected !== ch) {
        return `${filePath}:${line} — Mismatched "${ch}"${top ? ` (expected "${top.expected}" opened at line ${top.line})` : ""}`;
      }
    }
  }

  if (inBlockComment) {
    return `${filePath} — Unterminated block comment /*`;
  }
  if (inTemplate) {
    return `${filePath} — Unterminated template literal \``;
  }
  if (stack.length) {
    const last = stack[stack.length - 1];
    return `${filePath}:${last.line} — Unclosed delimiter expecting "${last.expected}"`;
  }
  return null;
}

export async function runSandboxedVerification({ files }) {
  const overallStart = Date.now();
  const checks = [];
  const workspace = await mkdtemp(path.join(os.tmpdir(), "autodev-verify-"));

  try {
    // Check 1: Path & Boundary Isolation Check
    const pathStart = Date.now();
    const unsafePaths = [];
    for (const file of files) {
      if (
        !file.path ||
        file.path.startsWith("/") ||
        file.path.includes("..") ||
        file.path.includes("\\") ||
        FORBIDDEN_PATH_REGEX.test(file.path)
      ) {
        unsafePaths.push(file.path);
      }
    }
    checks.push({
      name: "path-isolation",
      command: "sandbox:verify-paths",
      passed: unsafePaths.length === 0,
      exitCode: unsafePaths.length === 0 ? 0 : 1,
      stdout:
        unsafePaths.length === 0
          ? `Verified ${files.length} target path(s) stay inside repository boundaries.`
          : "",
      stderr: unsafePaths.length
        ? `Blocked unsafe or restricted paths: ${unsafePaths.join(", ")}`
        : "",
      durationMs: Date.now() - pathStart,
      timedOut: false,
    });

    // Check 2: Secret & Credential Leak Scan
    const secretStart = Date.now();
    const filesMap = Object.fromEntries(
      files.map((f) => [f.path, f.newContent]),
    );
    const secretFindings = scanFilesForSecrets(filesMap);
    checks.push({
      name: "secret-scan",
      command: "sandbox:scan-secrets",
      passed: secretFindings.length === 0,
      exitCode: secretFindings.length === 0 ? 0 : 1,
      stdout:
        secretFindings.length === 0
          ? "No hardcoded credentials, tokens, or private keys detected."
          : "",
      stderr: secretFindings.length
        ? `Secret scanner blocked credentials in: ${secretFindings.map((s) => `${s.file} (${s.type})`).join(", ")}`
        : "",
      durationMs: Date.now() - secretStart,
      timedOut: false,
    });

    // Materialize files in isolated temp workspace for syntax/build verification
    for (const file of files) {
      if (unsafePaths.includes(file.path)) continue;
      const absTarget = path.resolve(workspace, ...file.path.split("/"));
      if (!absTarget.startsWith(`${path.resolve(workspace)}${path.sep}`)) {
        continue;
      }
      await mkdir(path.dirname(absTarget), { recursive: true });
      await writeFile(absTarget, file.newContent, "utf8");
    }

    // Check 3: Isolated Subprocess Syntax & Structural Compilation Check
    const syntaxStart = Date.now();
    const syntaxErrors = [];
    let checkedCount = 0;

    for (const file of files) {
      if (unsafePaths.includes(file.path)) continue;
      const ext = path.posix.extname(file.path).toLowerCase();
      const absTarget = path.resolve(workspace, ...file.path.split("/"));

      if ([".js", ".mjs", ".cjs"].includes(ext)) {
        checkedCount += 1;
        const res = await runIsolatedNodeCheck(absTarget, workspace);
        if (res.exitCode !== 0) {
          syntaxErrors.push(
            `${file.path}:\n${res.stderr || res.stdout || "Syntax check failed"}`,
          );
        }
      } else if (ext === ".json") {
        checkedCount += 1;
        try {
          JSON.parse(file.newContent);
        } catch (err) {
          syntaxErrors.push(`${file.path}: Invalid JSON — ${err.message}`);
        }
      } else if ([".jsx", ".ts", ".tsx", ".css"].includes(ext)) {
        checkedCount += 1;
        const balanceError = validateBracketAndStringBalance(
          file.path,
          file.newContent,
        );
        if (balanceError) {
          syntaxErrors.push(balanceError);
        }
      }
    }

    checks.push({
      name: "syntax-and-compile",
      command: "node --max-old-space-size=128 --check (isolated env)",
      passed: syntaxErrors.length === 0,
      exitCode: syntaxErrors.length === 0 ? 0 : 1,
      stdout:
        syntaxErrors.length === 0
          ? `Syntax and compilation checks passed across ${checkedCount} code/config file(s).`
          : "",
      stderr: syntaxErrors.join("\n\n"),
      durationMs: Date.now() - syntaxStart,
      timedOut: false,
    });

    // Check 4: Static Lint & Safety Invariants Check
    const lintStart = Date.now();
    const lintErrors = [];
    for (const file of files) {
      const text = String(file.newContent || "");
      if (/^(?:<{7}|={7}|>{7})\s/m.test(text)) {
        lintErrors.push(`${file.path}: Unresolved Git merge conflict markers detected`);
      }
      if (!text.trim() && file.action !== "delete") {
        lintErrors.push(`${file.path}: Generated file is unexpectedly empty`);
      }
      if (/\.(js|jsx|ts|tsx|mjs)$/i.test(file.path) && /\bdebugger\s*;/.test(text)) {
        lintErrors.push(`${file.path}: Forbidden debugger statement left in code`);
      }
      if (
        /(?:^|\/)(?:tests?|__tests__)\/.*|\.(?:test|spec)\.(?:js|jsx|ts|tsx|mjs)$/i.test(
          file.path,
        ) &&
        /(?:expect\s*\(\s*true\s*\)\.to(?:Be|Equal)\(\s*true\s*\)|assert\.(?:ok|equal)\(\s*true\s*\))/.test(
          text,
        ) &&
        text.split(/\b(?:expect|assert)\b/).length <= 2
      ) {
        lintErrors.push(
          `${file.path}: Trivial test assertion (e.g. expect(true)) detected with no meaningful behavioral assertions`,
        );
      }
    }

    checks.push({
      name: "lint-and-quality",
      command: "sandbox:static-lint",
      passed: lintErrors.length === 0,
      exitCode: lintErrors.length === 0 ? 0 : 1,
      stdout:
        lintErrors.length === 0
          ? "Static lint and code integrity assertions passed."
          : "",
      stderr: lintErrors.join("\n"),
      durationMs: Date.now() - lintStart,
      timedOut: false,
    });

    const failedChecks = checks.filter((c) => !c.passed);
    const passed = failedChecks.length === 0;
    const errorOutput = failedChecks
      .map((c) => `[${c.name}] ${c.stderr || c.stdout}`)
      .join("\n\n");

    return {
      sandboxMode: "isolated_sandbox_runner",
      passed,
      checks,
      summary: passed
        ? `All ${checks.length} isolated verification checks passed.`
        : `${failedChecks.length} of ${checks.length} verification check(s) failed.`,
      errorOutput,
      totalDurationMs: Date.now() - overallStart,
    };
  } finally {
    await rm(workspace, { recursive: true, force: true }).catch(() => {});
  }
}
