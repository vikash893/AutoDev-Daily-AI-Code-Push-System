import { redact } from "../utils/redact.js";

const RENEW_LOCK_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0
`;

const RELEASE_LOCK_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

export async function acquireProjectLock(
  redis,
  projectId,
  runId,
  options = {},
) {
  const key = `autodev:project-lock:${projectId}`;
  const ttlMs = options.ttlMs || 60000;
  const acquired = await redis.set(key, runId, "PX", ttlMs, "NX");
  if (acquired !== "OK") return null;

  const onRenewError =
    options.onRenewError ||
    ((error) => {
      console.error(
        JSON.stringify({
          level: "error",
          event: "PROJECT_LOCK_RENEWAL_FAILED",
          projectId,
          message: redact(error.message),
        }),
      );
    });
  const timer = setInterval(
    () => {
      redis.eval(RENEW_LOCK_SCRIPT, 1, key, runId, ttlMs).catch((error) => {
        onRenewError(error);
      });
    },
    Math.floor(ttlMs / 3),
  );
  timer.unref?.();

  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    clearInterval(timer);
    await redis.eval(RELEASE_LOCK_SCRIPT, 1, key, runId);
  };
  release.assertHeld = async () => {
    if (released || (await redis.get(key)) !== runId) {
      const error = new Error(`Project lock was lost for project ${projectId}`);
      error.code = "PROJECT_LOCK_LOST";
      throw error;
    }
  };
  return release;
}
