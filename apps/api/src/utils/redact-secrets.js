const secretPatterns = [
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /(\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
  /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/@\s]+@/gi,
];

export function redactSecrets(value) {
  return secretPatterns.reduce((message, pattern) => message.replace(pattern, (...args) => {
    const prefix = typeof args[1] === "string" ? args[1] : "";
    return prefix ? `${prefix}[REDACTED]` : "[REDACTED]";
  }), String(value));
}
