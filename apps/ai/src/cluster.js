import cluster from "node:cluster";
import os from "node:os";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAiApp } from "./server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

function resolveWorkerCount(raw) {
  if (!raw || String(raw).toLowerCase() === "auto") {
    return Math.min(4, Math.max(2, os.cpus().length));
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(16, parsed) : 2;
}

const port = Number(process.env.AI_PORT || 4001);

if (cluster.isPrimary) {
  const workerCount = resolveWorkerCount(process.env.CLUSTER_WORKERS);
  console.log(
    `[AI Cluster] Primary pid=${process.pid} spawning ${workerCount} load-balanced AI worker(s) on port ${port}`,
  );
  for (let i = 0; i < workerCount; i += 1) {
    cluster.fork();
  }
  cluster.on("exit", (worker, code, signal) => {
    if (!worker.exitedAfterDisconnect) {
      console.warn(
        `[AI Cluster] Worker pid=${worker.process.pid} exited (${code || signal}); replacing...`,
      );
      cluster.fork();
    }
  });
} else {
  const app = createAiApp();
  app.listen(port, () => {
    console.log(`AI cluster worker pid=${process.pid} listening on port ${port}`);
  });
}
