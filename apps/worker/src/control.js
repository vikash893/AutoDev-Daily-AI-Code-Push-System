import "dotenv/config";
import IORedis from "ioredis";
import { setKillSwitch, setWorkerPaused } from "./safety/killSwitch.js";
import { redact } from "./utils/redact.js";

const command = process.argv[2];
const commands = {
  kill: (redis) => setKillSwitch(redis, true),
  unkill: (redis) => setKillSwitch(redis, false),
  pause: (redis) => setWorkerPaused(redis, true),
  resume: (redis) => setWorkerPaused(redis, false),
};

if (!commands[command]) {
  console.error(
    "Usage: node apps/worker/src/control.js <kill|unkill|pause|resume>",
  );
  process.exitCode = 2;
} else if (!process.env.REDIS_URL) {
  console.error("REDIS_URL is required");
  process.exitCode = 1;
} else {
  const redis = new IORedis(process.env.REDIS_URL);
  try {
    await commands[command](redis);
    console.log(`Worker ${command} command completed`);
  } catch (error) {
    console.error(`Worker ${command} failed: ${redact(error.message)}`);
    process.exitCode = 1;
  } finally {
    await redis.quit();
  }
}
