import { Writable } from "node:stream";

const SENSITIVE_ENV_KEY_RE =
  /(secret|token|password|passwd|api_key|apikey|private_key|github|redis|mongo|database|openai|anthropic|google_ai|aws_|jwt)/i;

/**
 * Computes Docker HostConfig resource limits from worker sandbox config.
 * @param {object} sandboxConfig
 */
export function buildSandboxLimits(sandboxConfig = {}) {
  const cpuLimit = Number(sandboxConfig.cpuLimit ?? 1.0);
  const memoryMb = Number(sandboxConfig.memoryMb ?? 1024);
  const pidsLimit = Number(sandboxConfig.pidsLimit ?? 128);
  const timeoutMs = Number(sandboxConfig.timeoutMs ?? 300_000);
  const maxOutputBytes = Number(sandboxConfig.maxOutputBytes ?? 262_144);

  const memoryBytes = Math.max(128, memoryMb) * 1024 * 1024;
  return {
    nanoCpus: Math.max(100_000_000, Math.round(cpuLimit * 1_000_000_000)),
    memoryBytes,
    memorySwapBytes: memoryBytes,
    pidsLimit: Math.max(16, pidsLimit),
    timeoutMs: Math.max(1000, timeoutMs),
    maxOutputBytes: Math.max(4096, maxOutputBytes),
  };
}

/**
 * Builds a clean, credential-free environment map for sandbox execution.
 * Strips all worker credentials (Redis, backend secret, GitHub token, AI keys).
 * @param {Record<string, string>} [extraSafeEnv={}]
 * @returns {Record<string, string>}
 */
export function buildSandboxEnv(extraSafeEnv = {}) {
  const baseEnv = {
    CI: "true",
    NODE_ENV: "test",
    HOME: "/tmp",
    npm_config_cache: "/tmp/.npm",
    npm_config_update_notifier: "false",
    PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
  };

  for (const [key, val] of Object.entries(extraSafeEnv || {})) {
    if (SENSITIVE_ENV_KEY_RE.test(key)) continue;
    if (typeof val === "string") {
      baseEnv[key] = val;
    }
  }

  return baseEnv;
}

/**
 * Formats an environment map as `KEY=VALUE` strings for Docker.
 * @param {Record<string, string>} envMap
 */
export function toDockerEnvArray(envMap) {
  return Object.entries(envMap).map(([k, v]) => `${k}=${v}`);
}

/**
 * Creates a bounded writable stream that prevents unlimited memory consumption.
 * @param {number} maxBytes
 */
export function createBoundedOutputStream(maxBytes = 262_144) {
  const chunks = [];
  let totalBytes = 0;
  let truncated = false;

  const stream = new Writable({
    write(chunk, _encoding, callback) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      if (totalBytes < maxBytes) {
        const remaining = maxBytes - totalBytes;
        const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
        chunks.push(slice);
        totalBytes += slice.length;
        if (buf.length > remaining) {
          truncated = true;
        }
      } else {
        truncated = true;
      }
      callback();
    },
  });

  return {
    stream,
    getOutput() {
      const text = Buffer.concat(chunks).toString("utf8");
      return truncated ? `${text}\n... [OUTPUT TRUNCATED AT ${maxBytes} BYTES] ...` : text;
    },
    isTruncated() {
      return truncated;
    },
  };
}
