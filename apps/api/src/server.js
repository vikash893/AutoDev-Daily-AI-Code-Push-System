import dotenv from "dotenv";
import path, { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { closeRunQueue, initializeRunQueue } from "./config/queue.js";
import { redactSecrets } from "./utils/redact-secrets.js";

dotenv.config({ path: path.resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env") });
const { default: app } = await import("./app.js");

const port = Number(process.env.API_PORT || 4000);

async function start() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET must be set to at least 32 characters");
  }
  await connectDatabase(process.env.MONGODB_URI);
  await initializeRunQueue();

  const server = app.listen(port, () => {
    console.log(`API listening on port ${port}`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await closeRunQueue();
      await disconnectDatabase();
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start().catch(async (error) => {
  try {
    await closeRunQueue();
    await disconnectDatabase();
  } catch (cleanupError) {
    console.error("API startup cleanup failed:", redactSecrets(cleanupError.message));
  }
  console.error("API startup failed:", redactSecrets(error.message));
  process.exitCode = 1;
});
