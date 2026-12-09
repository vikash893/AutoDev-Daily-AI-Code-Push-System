import test from "node:test";
import assert from "node:assert/strict";
import { pickAndEnqueueProject } from "../src/scheduler.js";

test("scheduler selects the highest-priority task and atomically claims before enqueue", async () => {
  const events = [];
  const redis = {
    get: async () => null,
    set: async () => "OK",
    eval: async () => 1,
  };
  const backend = {
    getEligibleTasks: async (projectId) => {
      events.push(["eligible", projectId]);
      return {
        tasks: [
          { id: "lower", status: "TODO", priority: 1, dependencies: [] },
          { id: "higher", status: "TODO", priority: 5, dependencies: [] },
        ],
      };
    },
    claimTask: async (projectId, taskId, source) => {
      events.push(["claim", taskId, source]);
      return {
        runId: "run-1",
        task: {
          id: taskId,
          status: "TODO",
          dependencies: [],
          attempts: 0,
          maxAttempts: 3,
        },
        project: { id: projectId, active: true },
      };
    },
  };
  const queue = {
    add: async (name, payload) => {
      events.push(["enqueue", name, payload.runId]);
      return { id: payload.runId };
    },
  };

  const result = await pickAndEnqueueProject({
    project: { id: "project-1", active: true },
    backend,
    queue,
    redis,
  });
  assert.equal(result.task.id, "higher");
  assert.deepEqual(events, [
    ["eligible", "project-1"],
    ["claim", "higher", "schedule"],
    ["enqueue", "run", "run-1"],
  ]);
});

test("scheduler never enqueues an unclaimed task", async () => {
  let enqueued = false;
  const result = await pickAndEnqueueProject({
    project: { id: "project-1", active: true },
    backend: {
      getEligibleTasks: async () => ({
        tasks: [{ id: "task-1", status: "TODO" }],
      }),
      claimTask: async () => null,
    },
    queue: { add: async () => (enqueued = true) },
    redis: {
      get: async () => null,
      set: async () => "OK",
      eval: async () => 1,
    },
  });
  assert.equal(result, null);
  assert.equal(enqueued, false);
});
