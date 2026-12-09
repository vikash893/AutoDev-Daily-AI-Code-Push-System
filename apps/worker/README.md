# AutoDev execution worker

The worker consumes `run` jobs from BullMQ, validates the backend claim, locks
the project in Redis, clones an allowlisted GitHub repository, builds bounded
AI context, applies a validated patch, runs verification in Docker, and creates
a draft pull request only after every configured check passes.

The worker never marks a task `DONE`; the backend must do that after it confirms
the corresponding pull request has been merged.

## Setup

From the monorepo root:

```powershell
npm install
Copy-Item .env.example .env
docker compose -f infrastructure\docker\docker-compose.yml up -d
docker build -f infrastructure\docker\sandbox.Dockerfile -t autodev-sandbox:local .
```

Set `SANDBOX_IMAGE=autodev-sandbox:local` if using the custom sandbox image,
then start the worker:

```powershell
npm run dev:worker
```

Set `WORKER_SERVICE_TOKEN` and `BACKEND_API_URL` in `.env`. The backend service
token is sent only to the backend and its internal AI patch endpoint. Do not
put credentials in repository URLs. For private repositories, configure
`GITHUB_TOKEN` and a comma-separated `GITHUB_REPOSITORY_ALLOWLIST` such as
`your-org/service-a,your-org/service-b`.

`DRY_RUN=true` and `SANDBOX_NETWORK=none` are the safe defaults. Dry runs still
clone, generate, patch, and verify, but never push a branch or create a PR.
The repository allowlist is required for every run. Before enabling writes,
authorize the target repositories and set `DRY_RUN=false`. To allow package
installation in the sandbox, explicitly set
`SANDBOX_NETWORK=bridge`; this permits network access from code running inside
the container. Never run this service with an unrestricted Docker socket on an
untrusted host.

## Backend contract

The API owns task/run persistence, task dependency state, and atomic claim
semantics. The worker does not access MongoDB or Redis task records directly.
Worker task/run/log calls use
`BACKEND_API_URL + BACKEND_API_PREFIX`. The AI request uses the backend origin
plus its separately rooted `/api/v1/internal/ai/generate-patch` route:

| Method  | Path                                                | Expected payload                                                                                                  |
| ------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GET`   | `/projects/active`                                  | `[{ id, active, timezone, schedule: { cron } }]`                                                                  |
| `GET`   | `/projects/{projectId}/tasks/eligible`              | `{ tasks: [{ id, status, dependencies, priority, attempts, maxAttempts, conflictingRun, createdAt }] }`           |
| `POST`  | `/projects/{projectId}/tasks/{taskId}/claim`        | `{ source: "schedule" }`; atomically rechecks eligibility and returns `{ runId, task, project }` or `204`         |
| `PATCH` | `/runs/{runId}`                                     | `{ status, ...details }`; statuses include `QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`, `NEEDS_HUMAN`, `CANCELLED` |
| `POST`  | `/runs/{runId}/logs`                                | `{ step, level, message, metadata, timestamp }`                                                                   |
| `POST`  | `BACKEND_API_URL/api/v1/internal/ai/generate-patch` | AI patch request described below                                                                                  |

Claimed projects include `id`, `active`, `repositoryUrl`, `defaultBranch`, and
optional `checks: { install, lint, test, build }`. Claimed tasks include `id`,
`title`, `description`, completed `dependencies`, optional
`priority`, `attempts`, `maxAttempts`, and `fileHints`. The atomic claim must
exclude tasks with a conflicting active run and return the task's attempt
count before the worker starts. Include `claimedFromStatus: "TODO"` and
`attemptCountBeforeClaim` when the claim response reserves the task by changing
its current state or increments its attempt counter. The worker verifies the
returned claim again. String priorities `critical`, `urgent`, `P0`, `high`,
`P1`, `medium`, `P2`, `normal`, `low`, `P3`, `lowest`, and `P4` are recognized;
numeric priorities sort highest number first.
The claim endpoint should be idempotent for a task with an existing queued run,
so a transient Redis enqueue failure can be recovered by a later schedule tick.

The AI request body contains `runId`, `task`, `conventions`, `repoTree`,
`contextFiles`, `previousPatch`, `errorOutput`, `attempt`, and `maxTokens`. The
response is `{ "patch": { "summary": "...", "operations": [...] } }` or that
patch object directly. Operations are:

- `{ "action": "create", "path": "...", "content": "..." }`
- `{ "action": "replace", "path": "...", "content": "...", "expectedHash": "<sha256>" }`
- `{ "action": "edit", "path": "...", "search": "...", "replace": "..." }`

Edits must match exactly once. Replacements must include the SHA-256 hash of
the current UTF-8 file content. The contract is defined in
`packages/contracts/patch.schema.js`.

Manual runs are queued by the backend on `WORKER_QUEUE_NAME` with the job name
`run` and data `{ runId, task, project }`. `runId` is the idempotent BullMQ job
ID. The scheduled picker lists eligible tasks, prioritizes them, and calls the
backend's atomic claim before enqueueing. Daily schedules use each project's
IANA `timezone` and optional five-field `schedule.cron`; set
`SCHEDULER_ENABLED=true` to register them at worker startup.

## Verification, retries, controls

Verification runs installation, lint, tests, and build in order. Project
`checks` override defaults; for Node projects, defaults are inferred from lock
files and package scripts. Commands run in fresh containers with a read-only
root filesystem, no Linux capabilities, no-new-privileges, bounded memory,
CPU, PIDs, output, and execution time. Only the cloned repository is mounted
writable. `MAX_RETRIES` is limited to 0–2 corrections after the initial
generation.

Secret-bearing paths are excluded from AI context; AI changes are scanned for
common credentials before they are written or pushed. Logs are redacted. A
project lock is leased and renewed while a run is active. BullMQ recovers
stalled jobs and fails a run after repeated worker loss.

Use the following commands from the repository root to pause/resume new jobs
or stop active work:

```powershell
node apps/worker/src/control.js pause
node apps/worker/src/control.js resume
node apps/worker/src/control.js kill
node apps/worker/src/control.js unkill
```

Pause waits for active jobs to finish. The kill switch cancels sandbox commands
and stops work at the next pipeline boundary. The backend remains responsible
for applying `NEEDS_HUMAN` after exhausted verification and for marking tasks
done only after PR merge confirmation.

## Tests

```powershell
npm run test --workspace @autodev/worker
npm run test:integration --workspace @autodev/worker
```

The integration test exercises the AI response contract through schema
validation and patch application without requiring GitHub, Redis, or Docker
credentials.

The worker image can be built from the monorepo root with
`docker build -f apps/worker/Dockerfile -t autodev-worker .`. A containerized
worker also needs access to a Docker daemon for isolated verification
containers; mount the host Docker socket only in a trusted deployment.
