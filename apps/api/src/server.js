import path from "node:path";
import { pathToFileURL } from "node:url";
import app from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/db.js";
import { getEnv } from "./config/env.js";
import { closeRedis, getRedisStatus, initRedis } from "./config/redis.js";
import {
  startBackgroundExecutionWorker,
  stopBackgroundExecutionWorker,
} from "./services/agentRunner.service.js";
import {
  startPersistentScheduler,
  stopPersistentScheduler,
} from "./services/scheduler.service.js";

export async function startApiServer() {
  const env = getEnv();
  await connectDatabase();
  console.log(`[Database] Connected to MongoDB (pid=${process.pid})`);

  await initRedis();
  console.log(`[Redis] Status: ${getRedisStatus()} (pid=${process.pid})`);

  if (env.backgroundRunnerEnabled) {
    startBackgroundExecutionWorker({ pollMs: 2500, concurrency: 2 });
    startPersistentScheduler({ pollMs: 10000 });
    console.log(
      `[Orchestrator] Background execution queue and persistent scheduler active (pid=${process.pid})`,
    );
  }

  const server = app.listen(env.apiPort, () => {
    console.log(`API listening on port ${env.apiPort} (pid=${process.pid})`);
  });

  const shutdown = async () => {
    stopBackgroundExecutionWorker();
    stopPersistentScheduler();
    server.close();
    await closeRedis();
    await disconnectDatabase();
    process.exit(0);
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  startApiServer().catch((error) => {
    console.error("[API Startup Error]", error.message);
    process.exitCode = 1;
  });
}
