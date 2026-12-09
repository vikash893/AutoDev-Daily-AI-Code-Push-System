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
  [
    "generic_secret",
    /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*["'][^"']{8,}["']/i,
  ],
];

export function scanForSecrets(files) {
  const findings = [];
  for (const [file, content] of Object.entries(files)) {
    for (const [type, pattern] of SECRET_PATTERNS) {
      if (pattern.test(content)) findings.push({ file, type });
      pattern.lastIndex = 0;
    }
  }
  return findings;
}

export function assertNoSecrets(files) {
  const findings = scanForSecrets(files);
  if (findings.length) {
    const error = new Error(
      `Secret scan blocked changes in: ${findings.map(({ file }) => file).join(", ")}`,
    );
    error.code = "SECRET_DETECTED";
    throw error;
  }
}
