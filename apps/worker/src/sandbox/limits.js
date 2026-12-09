export function getSandboxLimits(config) {
  return {
    memory: config.sandboxMemoryBytes,
    nanoCpus: config.sandboxCpuCount * 1_000_000_000,
    pidsLimit: config.sandboxPidsLimit,
    timeoutMs: config.sandboxTimeoutMs,
    networkMode: config.sandboxNetwork,
    outputLimitBytes: config.maxOutputBytes,
  };
}
