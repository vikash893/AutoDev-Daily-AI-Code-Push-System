const REDACTED = "[REDACTED]";

const PATTERN_REPLACEMENTS = [
  // Private key blocks
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
  // URL embedded credentials: scheme://user:pass@host -> scheme://[REDACTED]@host
  [/\b([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/g, "$1[REDACTED]@"],
  [/\b([a-zA-Z][a-zA-Z0-9+.-]*:\/\/):([^/\s@]+)@/g, "$1:[REDACTED]@"],
  // GitHub tokens (classic + fine-grained)
  [/\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_GITHUB_TOKEN]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_GITHUB_TOKEN]"],
  // AWS access keys
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]"],
  // Anthropic / OpenAI / Google / Slack tokens
  [/\bsk-ant-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_API_KEY]"],
  [/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_API_KEY]"],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, "[REDACTED_API_KEY]"],
  [/\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, "[REDACTED_TOKEN]"],
  // Authorization headers
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [REDACTED]"],
  // Explicit key=value or key: value assignments for sensitive names
  [
    /\b([A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|API_KEY|APIKEY|ACCESS_KEY|AUTH_TOKEN|ACCESS_TOKEN|REFRESH_TOKEN|PRIVATE_KEY|GITHUB_TOKEN|INTERNAL_API_SECRET|CLIENT_SECRET|JWT_SECRET|OPENAI_API_KEY|ANTHROPIC_API_KEY|GOOGLE_AI_API_KEY)[A-Z0-9_]*)\s*([:=])\s*("[^"\r\n]+"|'[^'\r\n]+'|[^\s,\r\n;]+)/gi,
    "$1$2[REDACTED]",
  ],
];

const SENSITIVE_KEY_RE =
  /(password|passwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|authorization|cookie|credential)/i;

/**
 * Escapes regex metacharacters in a literal secret string.
 * @param {string} str
 */
function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Creates a redactor bound to optional known secret literals (e.g. from env config).
 * @param {string[]} [knownSecrets=[]]
 */
export function createRedactor(knownSecrets = []) {
  const secretPatterns = knownSecrets
    .filter((s) => typeof s === "string" && s.trim().length >= 4)
    .sort((a, b) => b.length - a.length)
    .map((s) => new RegExp(escapeRegExp(s), "g"));

  /**
   * Redacts secrets from a string.
   * @param {string} input
   * @returns {string}
   */
  function redactString(input) {
    let output = input;
    for (const pattern of secretPatterns) {
      output = output.replace(pattern, REDACTED);
    }
    for (const [regex, replacement] of PATTERN_REPLACEMENTS) {
      output = output.replace(regex, replacement);
    }
    return output;
  }

  /**
   * Recursively redacts strings, objects, arrays, and Error instances without mutating inputs.
   * @param {unknown} value
   * @param {WeakSet<object>} [seen]
   * @returns {unknown}
   */
  function redact(value, seen = new WeakSet()) {
    if (value === null || value === undefined) return value;
    if (typeof value === "string") return redactString(value);
    if (typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value !== "object") return String(value);

    if (seen.has(value)) return "[Circular]";
    seen.add(value);

    if (value instanceof Error) {
      return {
        name: value.name,
        message: redactString(value.message || ""),
        ...(value.code ? { code: value.code } : {}),
        ...(value.stack ? { stack: redactString(value.stack) } : {}),
      };
    }

    if (Array.isArray(value)) {
      return value.map((item) => redact(item, seen));
    }

    const sanitized = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(key) && val !== null && val !== undefined && val !== "") {
        sanitized[key] = typeof val === "object" ? redact(val, seen) : REDACTED;
      } else {
        sanitized[key] = redact(val, seen);
      }
    }
    return sanitized;
  }

  return redact;
}

export const defaultRedact = createRedactor();

export function redact(value, extraSecrets = []) {
  if (!extraSecrets || extraSecrets.length === 0) {
    return defaultRedact(value);
  }
  return createRedactor(extraSecrets)(value);
}
