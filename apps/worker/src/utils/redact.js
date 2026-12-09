const REDACTION_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\bnpm_[A-Za-z0-9]{30,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\bAuthorization\s*[:=]\s*["']?[^"' \r\n,;]+/gi,
  /\b(password|passwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*["']?[^"' \r\n,;]+/gi,
  /--(?:password|passwd|secret|api[_-]?key|access[_-]?token|token)\s+["']?[^\s"']+/gi,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
];

export function redact(value) {
  let text = String(value ?? "");
  for (const pattern of REDACTION_PATTERNS) {
    text = text.replace(pattern, "[REDACTED]");
  }
  return text;
}

export function redactObject(value) {
  if (Array.isArray(value)) return value.map(redactObject);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        /password|passwd|secret|api[_-]?key|(?:^|[_-])token(?:$|[_-])|(?:access|refresh|github|service)[_-]?token|authorization|credential/i.test(
          key,
        )
          ? "[REDACTED]"
          : redactObject(item),
      ]),
    );
  }
  return typeof value === "string" ? redact(value) : value;
}
