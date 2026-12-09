import test from "node:test";
import assert from "node:assert/strict";
import { DelayedError } from "bullmq";
import { enqueueRun, processRunJob } from "../src/queue.js";

test("queues one idempotent run job by run ID", async () => {
  let call;
  const queue = {
    add: async (...args) => {
      call = args;
      return {};
    },
  };
  await enqueueRun(queue, {
    runId: "run-1",
    project: { id: "project-1" },
    task: { id: "task-1" },
  });
  assert.equal(call[0], "run");
  assert.equal(call[2].jobId, "run-1");
});

test("delays rather than drops runs blocked by a project lock", async () => {
  let delay;
  await assert.rejects(
    processRunJob(
      {
        data: {},
        token: "lock-token",
        moveToDelayed: async (timestamp, token) => {
          delay = { timestamp, token };
        },
      },
      {
        config: { projectLockRetryMs: 1000 },
        executeRun: async () => ({ status: "QUEUED" }),
      },
    ),
    (error) => error instanceof DelayedError,
  );
  assert.equal(delay.token, "lock-token");
  assert.ok(delay.timestamp > Date.now() - 1000);
});
