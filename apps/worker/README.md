# AutoDev Worker (`@autodev/worker` — Module 5)

Autonomous code execution engine for the AutoDev monorepo. Consumes BullMQ run jobs produced by `apps/api`, selects eligible tasks, clones target repositories safely, builds budgeted repository context, requests AI-generated patches via `apps/api` (`apps/ai`), validates and atomically applies patches, executes verification inside isolated Docker containers, retries failures up to two times, scans for secrets, pushes branches, and opens GitHub Pull Requests.

---

## 1. Worker Architecture

```text
BullMQ Job (Redis)
   │
   ▼
RunQueueConsumer (src/queue.js) ──► Idempotency & Payload Validation (@autodev/contracts/job.schema)
   │
   ▼
Central Runner (src/runner.js)
   ├── PICK_TASK           (src/pipeline/picker.js)
   ├── ACQUIRE_LOCK        (src/safety/lock.js)
   ├── CHECK_KILL_SWITCH   (src/safety/killSwitch.js)
   ├── CLONE_REPOSITORY    (src/pipeline/clone.js)
   ├── BUILD_CONTEXT       (src/pipeline/context.js)
   ├── GENERATE_PATCH      (src/pipeline/generate.js ──► POST /api/v1/internal/ai/generate-patch)
   ├── VALIDATE_PATCH      (src/pipeline/patch.js ◄── @autodev/contracts/patch.schema)
   ├── APPLY_PATCH         (src/pipeline/patch.js)
   ├── RUN_VERIFICATION    (src/pipeline/checks.js ──► src/sandbox/docker.js)
   ├── RETRY_IF_FAILED     (src/pipeline/retry.js, max 2 retries)
   ├── SECRET_SCAN         (src/safety/secretScan.js)
   ├── CREATE_BRANCH       (src/pipeline/git.js)
   ├── COMMIT_AND_PUSH     (src/pipeline/git.js)
   ├── CREATE_PULL_REQUEST (src/pipeline/pullRequest.js ──► Octokit)
   ├── UPDATE_RUN_STATUS   (src/utils/backendClient.js + costCalculator.js)
   └── CLEANUP_AND_RELEASE (workspace rm + Redis/backend lock release in finally)
```

### Monorepo Integration (`apps/api`, `apps/ai`, `packages/contracts`)

- **`packages/contracts`**:
  - `job.schema.js` validates incoming BullMQ payloads (`{ runId, attempt }` with passthrough hydration).
  - `patch.schema.js` validates `{ patch, summary }` responses from the AI service.
  - `run.schema.js` & `task.schema.js` define base entity enums; the worker normalizes casing and maps extended lifecycle states (`NEEDS_HUMAN`, `CANCELLED`, `IN_REVIEW`) through `src/utils/backendClient.js`.
- **`apps/api`**:
  - Produces BullMQ jobs on Redis (`WORKER_QUEUE_NAME`).
  - Receives run status updates, live structured log events (`POST /api/v1/internal/runs/:runId/logs`), cost reports, and task status transitions (`IN_PROGRESS`, `IN_REVIEW`, `NEEDS_HUMAN`) via configurable internal HTTP adapters in `src/utils/backendClient.js`.
  - Proxies or serves `POST /api/v1/internal/ai/generate-patch` (backed by `apps/ai`).
  - Owns MongoDB persistence, SSE log streaming to `apps/web`, and webhook merge detection (`IN_REVIEW` -> `DONE`).
- **`apps/ai`**:
  - Owns LLM provider SDKs (OpenAI, Anthropic, Gemini) and prompt engineering. The worker never calls LLM providers directly.

> **Configurable Contract Adapters**: Where `apps/api` internal routes (run hydration, run/task status updates, log ingestion, kill-switch, backend locks, scheduler projects) are not yet finalized in `packages/contracts/api/`, `src/utils/backendClient.js` exposes configurable endpoint templates and `INTERNAL_AUTH_HEADER` via `.env` without modifying other modules.

---

## 2. Folder Structure

```text
apps/worker/
├── src/
│   ├── config.js               # Zod-validated env config & secret extraction
│   ├── errors.js               # Structured WorkerError & ErrorCodes
│   ├── queue.js                # BullMQ Worker consumer, idempotency, graceful shutdown
│   ├── runner.js               # Central 16-stage orchestration engine & daemon entrypoint
│   ├── scheduler.js            # Timezone-aware cron evaluator & backend/worker scheduler adapter
│   ├── pipeline/
│   │   ├── picker.js           # Priority, dependency, cycle, open-PR, & active-run filtering
│   │   ├── clone.js            # Isolated simple-git cloning & credential-free remote config
│   │   ├── context.js          # Repo tree, conventions, hints, keyword scoring, token budgeting
│   │   ├── generate.js         # Internal AI generate-patch client & schema validation
│   │   ├── patch.js            # Traversal/symlink/forbidden-path guards & atomic patch applier
│   │   ├── checks.js           # Ordered install -> lint -> test -> build verification
│   │   ├── retry.js            # Bounded retry loop (max 2) -> NEEDS_HUMAN on exhaustion
│   │   ├── git.js              # autodev/T-001-slug branch, conventional commit, safe push
│   │   └── pullRequest.js      # Octokit PR creator with duplicate-PR & rate-limit handling
│   ├── sandbox/
│   │   ├── docker.js           # Hardened dockerode container executor
│   │   ├── executor.js         # Docker executor + explicit dev-only local fallback guard
│   │   └── limits.js           # CPU, memory, PID, timeout, output cap, & clean env builders
│   ├── safety/
│   │   ├── secretScan.js       # Private key, GitHub, AWS, AI key, & .env leak detection
│   │   ├── redact.js           # Recursive token/password/URL credential redaction
│   │   ├── killSwitch.js       # Global/project pause & cancellation with active terminator hooks
│   │   └── lock.js             # Atomic Redis SET NX PX + Lua owner-checked distributed locks
│   └── utils/
│       ├── backendClient.js    # Configurable internal HTTP adapter for apps/api
│       ├── logger.js           # Redacted structured JSON logger + backend live event emitter
│       └── costCalculator.js   # costPaise = (inputTokens * inputRate) + (outputTokens * outputRate)
├── tests/
│   ├── unit/                   # Unit tests for picker, context, patch, safety, utils, GitHub/AI
│   └── integration/            # Integration tests for queue, sandbox, & real bare-git pipeline
├── Dockerfile
├── .env.example
├── package.json
└── README.md
```

---

## 3. Installation

Install dependencies once from the monorepo root:

```bash
npm install
```

---

## 4. Environment Setup

Copy `apps/worker/.env.example` (or root `.env.example`) and configure required values:

```bash
cp apps/worker/.env.example apps/worker/.env
```

Key variables:
- `REDIS_URL` — Redis connection string (e.g. `redis://localhost:6379`)
- `BACKEND_URL` — Internal API URL for `apps/api` (e.g. `http://localhost:4000`)
- `INTERNAL_API_SECRET` — Shared internal auth token sent via `INTERNAL_AUTH_HEADER` (`x-internal-secret`)
- `GITHUB_TOKEN` — GitHub PAT or installation token with `repo` / `pull_requests:write` scopes
- `WORKSPACE_ROOT` — Base directory for isolated per-run clones
- `SANDBOX_IMAGE` — Docker image for untrusted verification (default `node:22-alpine`)
- `DRY_RUN` — When `true`, skips `git push` and remote PR creation
- `PR_ONLY` — When `true`, blocks pushing directly to `main`, `master`, or `baseBranch`

---

## 5. Redis Configuration

Redis powers four worker subsystems:
1. **BullMQ Job Consumption**: Uses `ioredis` with `maxRetriesPerRequest: null` (required by BullMQ).
2. **Idempotency Guard**: `autodev:idempotency:run:<runId>:attempt:<attempt>` prevents duplicate execution.
3. **Distributed Project Locks**: `autodev:lock:project:<projectId>` using `SET ... PX ... NX` and Lua owner-token verification.
4. **Kill Switch / Cancellation Flags**: `autodev:killswitch:global`, `autodev:killswitch:project:<projectId>`, and `autodev:cancel:run:<runId>`.

Start local Redis via Docker Compose:

```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d redis
```

---

## 6. Docker Requirements

- Docker Engine / Docker Desktop must be running and accessible to the worker user.
- Pre-pull the configured sandbox image before running verification jobs:

```bash
docker pull node:22-alpine
```

- When running the worker itself inside a container, do **not** mount the Docker socket inside the untrusted verification container (`runInDockerContainer` only mounts `${workspaceDir}:/workspace:rw`).

---

## 7. Worker Startup Commands

From the monorepo root:

```bash
# Development mode (auto-reload)
npm run dev:worker

# Production mode
npm start --workspace=@autodev/worker
```

Inside `apps/worker`:

```bash
npm run start           # Central worker daemon (queue + optional scheduler)
npm run start:queue     # Standalone queue consumer
npm run start:scheduler # Standalone scheduler
```

---

## 8. Queue Integration

- Queue name: `WORKER_QUEUE_NAME` (default `autodev-runs`).
- Consumes BullMQ jobs produced by `apps/api` containing `{ runId, attempt }` (plus optional inline `project`, `task`, `tasks`).
- If only `{ runId, attempt }` is provided, the worker hydrates run/project metadata from `GET ${BACKEND_RUN_PATH_TEMPLATE}`.
- Non-retryable `WorkerError` failures (e.g. `INVALID_PATCH`, `SECRET_DETECTED`, `KILL_SWITCH_ACTIVE`, `RUN_CANCELLED`) are wrapped in `UnrecoverableError` so BullMQ does not wastefully re-queue them.

---

## 9. AI Service Integration

- Endpoint: `POST ${BACKEND_URL}/api/v1/internal/ai/generate-patch` (configurable via `AI_GENERATE_PATCH_PATH`).
- Request payload:
  `{ runId, task, conventions, repoTree, contextFiles, previousPatch, errorOutput, attempt, maxTokens }`.
- Validates responses against `@autodev/contracts/patch.schema` and supports structured `{ operations: [...] }` JSON patches as well as unified diffs.
- Handles HTTP timeouts (`AI_REQUEST_TIMEOUT_MS`), malformed JSON, 429 rate limits (`Retry-After`), and 5xx vs 4xx retry classification.

---

## 10. GitHub Authentication

- **Git CLI (`simple-git`)**: Never embeds tokens in `.git/config` or remote URLs. Passes `Authorization: basic <base64(x-access-token:TOKEN)>` purely via process-scoped `GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_0` / `GIT_CONFIG_VALUE_0` environment overrides with `allowEnvironment` whitelisting and `GIT_TERMINAL_PROMPT=0`.
- **GitHub REST API (`@octokit/rest`)**: Authenticates with `GITHUB_TOKEN`, checks for existing open PRs before creating a new one, and classifies 401/403/429/network errors.

---

## 11. Sandbox Security

Every verification command (`install`, `lint`, `test`, `build`) runs in an ephemeral Docker container configured with:
- **Non-root user** (`SANDBOX_USER=1000:1000`)
- **Workspace-only bind mount** (`${workspaceDir}:/workspace:rw`) — no host root or Docker socket mount
- **Dropped capabilities** (`CapDrop: ["ALL"]`) and `no-new-privileges:true`
- **Resource limits**: `NanoCpus`, `Memory`, `MemorySwap`, `PidsLimit`, `SANDBOX_TIMEOUT_MS`, and `SANDBOX_MAX_OUTPUT_BYTES`
- **Network isolation**: `SANDBOX_NETWORK_MODE=none` for lint/test/build (`SANDBOX_INSTALL_NETWORK_MODE=bridge` during `install` if needed)
- **Clean environment**: Strips `REDIS_URL`, `BACKEND_URL`, `INTERNAL_API_SECRET`, `GITHUB_TOKEN`, and AI API keys
- **Patch & secret guards**: Rejects `..` traversal, absolute paths, symlink escapes, `.env*`, `.github/workflows/**`, `.git/**`, lockfiles (unless enabled), binary files, ambiguous search-and-replace, oversized diffs, and secret leaks before push.

> **Development Fallback**: `ALLOW_UNSAFE_LOCAL_SANDBOX=true` allows running commands directly via `execa` only when `NODE_ENV !== "production"`, and logs a prominent security warning. It is strictly disabled in production and never activates silently.

---

## 12. Retry Behaviour

- Maximum **2 retries** after the initial attempt (`MAX_RETRIES=2`, hard-capped at `2`).
- On verification failure (`lint`, `test`, `build`, or `install`):
  1. Captures redacted error output and previous patch.
  2. Requests a corrected patch from the AI endpoint with `attempt` incremented.
  3. Resets the git workspace to base `HEAD` (`git reset --hard && git clean -fd`) so failed changes do not accumulate.
  4. Validates, applies, and re-verifies the corrected patch.
- If all attempts fail: marks both run and task `NEEDS_HUMAN`, stores redacted failure logs, skips branch/PR creation, cleans the workspace, and releases the project lock.

---

## 13. Run Status Lifecycle

- **Run Statuses**: `QUEUED` → `RUNNING` → `SUCCEEDED` | `FAILED` | `NEEDS_HUMAN` | `CANCELLED`
- **Task Statuses**: `TODO` → `IN_PROGRESS` → `IN_REVIEW` → `DONE`
- The worker transitions tasks to `IN_PROGRESS` after acquiring the project lock and `IN_REVIEW` after opening a PR. **The worker never marks a task `DONE`**; `apps/api` handles `IN_REVIEW` → `DONE` upon GitHub PR merge webhook events.

---

## 14. Testing Instructions

Run all worker unit and integration tests with Vitest:

```bash
# Run all tests
npm test --workspace=@autodev/worker

# Run only unit tests
npm run test:unit --workspace=@autodev/worker

# Run only integration tests
npm run test:integration --workspace=@autodev/worker

# Lint workspace
npm run lint
```

Integration tests spin up real temporary bare Git repositories with `simple-git` to verify cloning, patching, retrying, branch pushing, cleanup, and lock release without touching production repositories.

---

## 15. Troubleshooting

- **`DOCKER_UNAVAILABLE`**: Ensure Docker Desktop / `dockerd` is running and `SANDBOX_IMAGE` is pulled (`docker pull node:22-alpine`).
- **`REDIS_CONNECTION_ERROR`**: Verify Redis is running on `REDIS_URL` (`docker compose -f infrastructure/docker/docker-compose.yml up -d redis`).
- **`LOCK_ERROR`**: Another active run holds `autodev:lock:project:<projectId>`. Wait for completion or TTL expiration (`PROJECT_LOCK_TTL_MS`).
- **`INVALID_PATCH` (Ambiguous search-and-replace)**: The AI-supplied `search` text matched 0 or >1 locations; retries feed this error back to the AI service.
- **Windows sandbox `sh.exe` `0xC0000022` during local `git push` tests**: MSYS2 `git-receive-pack` requires `\BaseNamedObjects` access outside restricted AppContainer sandboxes.

---

## 16. Known Limitations

- **Authoritative Backend Contracts**: `apps/api` and `apps/ai` are currently initial scaffolds; internal HTTP endpoints use configurable path templates in `src/utils/backendClient.js` until finalized in `packages/contracts/api/`.
- **Single-repo per Run**: Each run clones and operates on one target repository at a time under a per-project distributed lock.
- **Line-level Patching**: File deletion operations and binary file patches are intentionally blocked by patch validation policy.
