const SECRET_PATTERNS = [
  ["private_key", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  [
    "github_token",
    /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  ],
  ["gitlab_token", /\bglpat-[A-Za-z0-9_-]{20,}\b/],
  ["npm_token", /\bnpm_[A-Za-z0-9]{30,}\b/],
  ["aws_access_key", /\bAKIA[0-9A-Z]{16}\b/],
  ["openai_key", /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ["stripe_key", /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/],
  ["google_api_key", /\bAIza[0-9A-Za-z_-]{30,}\b/],
  ["slack_token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
];

const REDACTION_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
];

export function redactText(value) {
  let text = String(value ?? "");
  for (const pattern of REDACTION_PATTERNS) {
    text = text.replace(pattern, "[REDACTED]");
  }
  return text;
}

export function scanFilesForSecrets(filesMap) {
  const findings = [];
  for (const [filePath, content] of Object.entries(filesMap)) {
    for (const [type, pattern] of SECRET_PATTERNS) {
      if (pattern.test(String(content ?? ""))) {
        findings.push({ file: filePath, type });
      }
      pattern.lastIndex = 0;
    }
  }
  return findings;
}
