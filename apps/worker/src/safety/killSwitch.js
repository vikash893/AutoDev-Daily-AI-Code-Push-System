export const KILL_SWITCH_KEY = "autodev:kill-switch";
export const PAUSE_KEY = "autodev:worker-paused";
export const CONTROL_CHANNEL = "autodev:worker-control";

export async function assertWorkerEnabled(redis) {
  const value = await redis.get(KILL_SWITCH_KEY);
  if (value === "1" || value?.toLowerCase() === "true") {
    const error = new Error("AutoDev worker kill switch is enabled");
    error.code = "WORKER_KILLED";
    throw error;
  }
}

export async function setKillSwitch(redis, enabled) {
  if (enabled) {
    await redis.set(KILL_SWITCH_KEY, "1");
  } else {
    await redis.del(KILL_SWITCH_KEY);
  }
}

export async function setWorkerPaused(redis, paused) {
  if (paused) {
    await redis.set(PAUSE_KEY, "1");
    await redis.publish(CONTROL_CHANNEL, "pause");
  } else {
    await redis.del(PAUSE_KEY);
    await redis.publish(CONTROL_CHANNEL, "resume");
  }
}
