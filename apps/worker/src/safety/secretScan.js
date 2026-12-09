import path from "node:path";
import { ErrorCodes, WorkerError } from "../errors.js";
import { redact } from "./redact.js";

const SECRET_RULES = [
  {
    name: "private_key",
    severity: "critical",
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/,
    message: "Private key material detected",
  },
  {
    name: "github_token",
    severity: "critical",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
    message: "GitHub personal access or OAuth token detected",
  },
  {
    name: "aws_access_key_id",
    severity: "critical",
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
    message: "AWS access key ID detected",
  },
  {
    name: "aws_secret_access_key",
    severity: "critical",
    regex: /\baws_secret_access_key\b\s*[:=]\s*["']?[A-Za-z0-9/+=]{30,}["']?/i,
    message: "AWS secret access key assignment detected",
  },
  {
    name: "openai_or_anthropic_key",
    severity: "critical",
    regex: /\bsk-ant-[A-Za-z0-9_-]{16,}\b|\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{24,}\b/,
    message: "AI provider API key detected",
  },
  {
    name: "google_api_key",
    severity: "critical",
    regex: /\bAIza[0-9A-Za-z_-]{30,}\b/,
    message: "Google API key detected",
  },
  {
    name: "slack_token",
    severity: "high",
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
    message: "Slack token detected",
  },
  {
    name: "url_credentials",
    severity: "high",
    regex: /\b(?:https?|mongodb(?:\+srv)?|rediss?|postgres(?:ql)?|mysql):\/\/[^/\s:@]+:[^/\s@]+@[^\s]+/i,
    message: "Embedded credentials inside connection URI detected",
  },
];

const ENV_SECRET_LINE_RE =
  /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*(?:SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|PRIVATE_KEY|ACCESS_KEY|CLIENT_SECRET|JWT_SECRET|MONGODB_URI|REDIS_URL|DATABASE_URL))\s*=\s*(.+?)\s*$/;

const PLACEHOLDER_VALUE_RE =
  /^(?:""|''|replace-with-[\w-]+|your[-_][\w-]+|changeme|example|placeholder|dummy|test[-_]?value|<[^>]+>|\$\{[^}]+\}|\$[A-Z0-9_]+)$/i;

function isSensitiveEnvFilename(filePath) {
  const base = path.posix.basename(filePath.replace(/\\/g, "/"));
  if (base === ".env.example" || base === ".env.sample" || base === ".env.template") {
    return false;
  }
  return base === ".env" || base.startsWith(".env.");
}

function isPlaceholderValue(rawVal) {
  const unquoted = rawVal.replace(/^["']|["']$/g, "").trim();
  if (!unquoted || unquoted.length < 6) return true;
  if (PLACEHOLDER_VALUE_RE.test(unquoted)) return true;
  if (/^x{4,}$/i.test(unquoted) || /^\*{4,}$/.test(unquoted)) return true;
  return false;
}

/**
 * Scans a single text buffer for secrets.
 * @param {string} content
 * @param {string} [filePath="unknown"]
 * @returns {Array<{ rule: string, file: string, line: number, severity: string, message: string, preview: string }>}
 */
export function scanTextForSecrets(content, filePath = "unknown") {
  if (typeof content !== "string" || content.length === 0) return [];
  const findings = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (isSensitiveEnvFilename(normalizedPath)) {
    findings.push({
      rule: "env_file_secret",
      file: normalizedPath,
      line: 1,
      severity: "critical",
      message: `Sensitive environment file "${normalizedPath}" must not be committed`,
      preview: normalizedPath,
    });
  }

  const lines = content.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const lineText = lines[idx];
    const lineNumber = idx + 1;

    for (const rule of SECRET_RULES) {
      if (rule.regex.test(lineText)) {
        findings.push({
          rule: rule.name,
          file: normalizedPath,
          line: lineNumber,
          severity: rule.severity,
          message: rule.message,
          preview: String(redact(lineText.trim().slice(0, 140))),
        });
      }
    }

    const envMatch = lineText.match(ENV_SECRET_LINE_RE);
    if (envMatch && !normalizedPath.endsWith(".env.example")) {
      const valuePart = envMatch[2];
      if (!isPlaceholderValue(valuePart)) {
        findings.push({
          rule: "env_secret_assignment",
          file: normalizedPath,
          line: lineNumber,
          severity: "high",
          message: `Hardcoded secret assignment for ${envMatch[1]}`,
          preview: `${envMatch[1]}=[REDACTED]`,
        });
      }
    }
  }

  return findings;
}

/**
 * Scans a unified git diff (only added lines + filenames) for leaked secrets.
 * Ignoring removed `-` lines avoids false positives when a task removes an old secret.
 * @param {string} diffText
 */
export function scanDiffForSecrets(diffText) {
  if (typeof diffText !== "string" || diffText.trim().length === 0) {
    return { clean: true, findings: [] };
  }

  const findings = [];
  const lines = diffText.split(/\r?\n/);
  let currentFile = "diff";
  let currentNewLine = 0;

  for (const line of lines) {
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice(6).trim();
      if (isSensitiveEnvFilename(currentFile)) {
        findings.push({
          rule: "env_file_secret",
          file: currentFile,
          line: 1,
          severity: "critical",
          message: `Sensitive environment file "${currentFile}" present in diff`,
          preview: currentFile,
        });
      }
      continue;
    }

    const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      currentNewLine = Number(hunkMatch[1]);
      continue;
    }

    if (line.startsWith("+") && !line.startsWith("+++")) {
      const addedContent = line.slice(1);
      const lineFindings = scanTextForSecrets(addedContent, currentFile);
      for (const f of lineFindings) {
        if (f.rule !== "env_file_secret") {
          findings.push({ ...f, line: currentNewLine || f.line });
        }
      }
      currentNewLine += 1;
    } else if (!line.startsWith("-")) {
      currentNewLine += 1;
    }
  }

  return {
    clean: findings.length === 0,
    findings,
  };
}

/**
 * Scans multiple files and optional git diff; throws WorkerError(SECRET_DETECTED) if unsafe.
 * @param {object} params
 * @param {Array<{ path: string, content: string }>} [params.files=[]]
 * @param {string} [params.diff=""]
 */
export function scanChanges({ files = [], diff = "" } = {}) {
  const findings = [];

  for (const file of files) {
    findings.push(...scanTextForSecrets(file.content || "", file.path));
  }

  if (diff) {
    const diffResult = scanDiffForSecrets(diff);
    // Deduplicate identical file+line+rule combinations
    for (const f of diffResult.findings) {
      const duplicate = findings.some(
        (existing) => existing.file === f.file && existing.rule === f.rule && existing.line === f.line,
      );
      if (!duplicate) {
        findings.push(f);
      }
    }
  }

  return {
    clean: findings.length === 0,
    findings,
  };
}

/**
 * Scans changes and throws a structured SECRET_DETECTED error if any secret is found.
 */
export function assertNoSecrets(params) {
  const result = scanChanges(params);
  if (!result.clean) {
    const summary = result.findings.map((f) => `${f.file}:${f.line} (${f.rule})`).join(", ");
    throw new WorkerError(ErrorCodes.SECRET_DETECTED, `Secret scan rejected changes: ${summary}`, {
      retryable: false,
      details: { findings: result.findings },
    });
  }
  return result;
}
