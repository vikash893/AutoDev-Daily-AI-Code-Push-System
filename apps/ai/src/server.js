import dotenv from "dotenv";
import path, { dirname } from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config({ path: path.resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env") });

const { default: app } = await import("./app.js");

const port = Number(process.env.AI_PORT || 4001);

const server = app.listen(port, () => {
  console.log(`AI service listening on port ${port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
