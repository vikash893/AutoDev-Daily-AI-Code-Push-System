import cluster from "node:cluster";
import os from "node:os";
import { getEnv } from "./config/env.js";
import { startApiServer } from "./server.js";

function resolveWorkerCount(raw) {
  if (!raw || String(raw).toLowerCase() === "auto") {
    return Math.min(4, Math.max(2, os.cpus().length));
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(16, parsed) : 2;
}

if (cluster.isPrimary) {
  const env = getEnv();
  const workerCount = resolveWorkerCount(env.clusterWorkers);
  console.log(
    `[API Cluster] Primary pid=${process.pid} spawning ${workerCount} load-balanced worker(s) on port ${env.apiPort}`,
  );

  for (let i = 0; i < workerCount; i += 1) {
    cluster.fork();
  }

  cluster.on("exit", (worker, code, signal) => {
    if (!worker.exitedAfterDisconnect) {
      console.warn(
        `[API Cluster] Worker pid=${worker.process.pid} exited (code=${code}, signal=${signal}); spawning replacement...`,
      );
      cluster.fork();
    }
  });

  const shutdownCluster = () => {
    for (const id of Object.keys(cluster.workers)) {
      cluster.workers[id]?.kill("SIGTERM");
    }
    setTimeout(() => process.exit(0), 2000).unref();
  };

  process.once("SIGINT", shutdownCluster);
  process.once("SIGTERM", shutdownCluster);
} else {
  startApiServer().catch((error) => {
    console.error(`[API Cluster Worker pid=${process.pid}] Error:`, error.message);
    process.exit(1);
  });
}
