# Shared contracts

Zod schemas in this package define the JSON shapes shared by the API, AI
service, frontend, and worker. Update callers and tests whenever a contract
changes; coordinate contract changes with the team before implementation.

- `task.schema.js` defines task IDs, acceptance criteria, priority, dependencies,
  file hints, lifecycle status, attempts, and pull request metadata.
- `run.schema.js` defines run identity, trigger, lifecycle status, duration,
  retry/cost metrics, and pull request/error metadata. The `cancelled` state is
  included for the run-cancellation API.
- `job.schema.js` defines the queue payload: `runId` and `attempt`.
- `patch.schema.js` defines the AI patch response shape.

The API uses the shared task schema for request validation and dispatches jobs
using the shared job payload shape. Do not send credentials or secrets through
these contracts.
