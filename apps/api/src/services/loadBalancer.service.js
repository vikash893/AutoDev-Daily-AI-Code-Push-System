export class ServiceLoadBalancer {
  constructor(urls = [], options = {}) {
    this.cooldownMs = options.cooldownMs ?? 15000;
    this.failureThreshold = options.failureThreshold ?? 2;
    this.nodes = [];
    this.cursor = 0;
    this.setTargets(urls);
  }

  setTargets(urls = []) {
    const cleanUrls = [
      ...new Set(
        (Array.isArray(urls) ? urls : String(urls || "").split(","))
          .map((u) => String(u || "").trim().replace(/\/$/, ""))
          .filter(Boolean),
      ),
    ];

    const prevMap = new Map(this.nodes.map((n) => [n.url, n]));
    this.nodes = cleanUrls.map((url) => {
      const prev = prevMap.get(url);
      return (
        prev || {
          url,
          activeConnections: 0,
          totalRequests: 0,
          consecutiveFailures: 0,
          circuitOpenUntil: 0,
          lastError: "",
          lastLatencyMs: 0,
        }
      );
    });
    if (this.cursor >= this.nodes.length) {
      this.cursor = 0;
    }
  }

  isNodeHealthy(node, now = Date.now()) {
    return node.circuitOpenUntil <= now;
  }

  /**
   * Selects upstream candidates ordered by round-robin starting point and lowest active connections,
   * prioritizing healthy nodes and placing half-open/cooled-down nodes at the tail as fallback.
   */
  getOrderedCandidates() {
    if (!this.nodes.length) return [];
    const now = Date.now();
    const count = this.nodes.length;
    const rotated = [];

    for (let i = 0; i < count; i += 1) {
      const idx = (this.cursor + i) % count;
      rotated.push(this.nodes[idx]);
    }
    this.cursor = (this.cursor + 1) % count;

    const healthy = rotated
      .filter((n) => this.isNodeHealthy(n, now))
      .sort((a, b) => a.activeConnections - b.activeConnections);
    const degraded = rotated.filter((n) => !this.isNodeHealthy(n, now));

    return healthy.length ? [...healthy, ...degraded] : rotated;
  }

  recordStart(node) {
    node.activeConnections += 1;
    node.totalRequests += 1;
  }

  recordSuccess(node, latencyMs = 0) {
    node.activeConnections = Math.max(0, node.activeConnections - 1);
    node.consecutiveFailures = 0;
    node.circuitOpenUntil = 0;
    node.lastError = "";
    node.lastLatencyMs = latencyMs;
  }

  recordFailure(node, errorMessage = "Upstream failure") {
    node.activeConnections = Math.max(0, node.activeConnections - 1);
    node.consecutiveFailures += 1;
    node.lastError = errorMessage;
    if (node.consecutiveFailures >= this.failureThreshold) {
      node.circuitOpenUntil = Date.now() + this.cooldownMs;
    }
  }

  getStats() {
    const now = Date.now();
    return this.nodes.map((n) => ({
      url: n.url,
      healthy: this.isNodeHealthy(n, now),
      activeConnections: n.activeConnections,
      totalRequests: n.totalRequests,
      consecutiveFailures: n.consecutiveFailures,
      lastLatencyMs: n.lastLatencyMs,
      lastError: n.lastError || null,
    }));
  }
}
