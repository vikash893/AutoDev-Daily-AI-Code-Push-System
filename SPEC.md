# AutoDev — Technical Specification (PS08)

## 1. System Overview
AutoDev is a full-stack, AI-powered autonomous code execution and scheduled Pull Request platform organized as a Node.js ES Modules monorepo:

- **`apps/web`** (React + Vite): Dashboard for project configuration, Gemini time-bound task division, dependency/eligibility inspection, live 3-tab run telemetry (Timeline/Logs, Unified Diff Viewer, Checks & Context), notifications, reviewer collaboration, and admin controls.
- **`apps/api`** (Express + MongoDB + BullMQ): Authentication, RBAC (`owner`, `reviewer`, `admin`), AES-256-GCM encryption for GitHub PATs and per-user Gemini API keys, task DAG validation, `tasks.json` GitHub repo sync, PR merge webhook + polling sync, daily budget enforcement, SSE live log streaming, and internal worker APIs (`/api/v1/internal/*`).
- **`apps/ai`** (Express + Gemini / Anthropic / OpenAI / Mock): Schema-validated AI gateway using `gemini-2.0-flash` (`responseMimeType: "application/json"`, `temperature: 0.2`) to divide milestones across timezone-aware `daily`, `interval`, or `window` schedules and generate structured code patches with 1 JSON/schema repair retry and trivial-test detection.
- **`apps/worker`** (Node.js + BullMQ + simple-git + Octokit + Dockerode): Authoritative worker daemon + scheduler polling scheduled tasks (`scheduledAt`) and cron slots, acquiring distributed locks, checking kill switches, cloning cleanly, building token-budgeted context, applying atomic search-and-replace patches, running lint/test/build checks inside sandboxed containers, retrying failed checks up to 2 times, scanning diffs for secrets, pushing feature branches, and opening Pull Requests.
- **`packages/contracts`**: Shared Zod validation contracts (`task.schema.js`, `run.schema.js`, `job.schema.js`, `patch.schema.js`).

## 2. Role-Based Access Control (RBAC)
- **Project Owner (`owner`)**: Creates projects, stores encrypted GitHub & Gemini credentials, divides milestones with Gemini, edits/triggers tasks, invites reviewers, pauses/resumes project execution, syncs `tasks.json` and PR statuses.
- **Reviewer (`reviewer`)**: Invited to specific projects by email (`POST /api/v1/projects/:id/reviewers`). Can read projects, tasks, runs, logs, diffs, and sync PR statuses; can update only task `notes` or transition `status` between `done` and `todo` (403 on unauthorized edits).
- **Administrator (`admin`)**: Views platform statistics and BullMQ queue depth (`GET /api/v1/admin/stats`), inspects all projects (`GET /api/v1/admin/projects`), enforces global limits (`PATCH /api/v1/admin/limits`), toggles project pause/budget (`PATCH /api/v1/admin/projects/:id`), and triggers the Global Kill Switch (`POST /api/v1/admin/kill-switch`).

## 3. Data & Execution Lifecycle
### Task Status Lifecycle
`backlog -> todo -> in_progress -> in_review -> done` (or `blocked` / `needs_human`)
- Tasks never transition to `done` when a PR is opened; they move to `in_review` and become `done` only when the GitHub PR merge webhook (`pull_request`) or PR sync (`POST /api/v1/projects/:id/sync-prs`) observes `merged: true`. If closed without merge, `in_review` returns to `todo`.

### Time-Bound Task Scheduling
1. User enters a main task/milestone, schedule mode (`daily`, `interval`, or `window`), target counts/times, and timezone (`Asia/Kolkata` by default).
2. `apps/ai` (`computeTimeBoundSlots`) computes ISO `scheduledAt` timestamps and sequential `dayNumber` slots.
3. Gemini divides the main task into ordered subtasks respecting DAG dependencies (`dependsOn`).
4. When `SCHEDULER_MODE=worker` and `ENABLE_SCHEDULER=true`, `WorkerScheduler` polls active projects (`GET /api/v1/internal/scheduler/projects`), checks due tasks (`scheduledAt <= now`, `status === "todo"`, all dependencies `done`, no lock), claims a Redis NX slot (`autodev:scheduler:slot:...`), and enqueues the run via `POST /api/v1/internal/runs`.

### Run Status Lifecycle
`queued -> running -> succeeded | failed | needs_human | cancelled`

## 4. Safety & Security Controls
- **PR-Only Default (`PR_ONLY`)**: Never pushes directly to default branch in `PR_ONLY` mode; creates feature branches `autodev/<taskId>-<slug>`. Supports `DRY_RUN` and `AUTO_MERGE_IF_GREEN`.
- **Credential Isolation**: GitHub PATs and Gemini API keys are encrypted at rest with AES-256-GCM (`GITHUB_TOKEN_ENCRYPTION_KEY`) in MongoDB (`select: false`). User Gemini API keys are decrypted server-side inside `apps/api` and forwarded to `apps/ai` — never exposed to `apps/worker` or sandbox containers.
- **Patch Guardrails**: Blocks `..` traversal, absolute paths, symlink escapes, `.env*`, `.github/workflows`, lockfiles (unless enabled), binary files, ambiguous multi-match edits, and file/line ceilings.
- **Secret Scanning & Log Redaction**: Scans final git diffs before pushing (`secretScan.js`) and redacts tokens/keys/credentials (`redact.js`) from logs, check outputs, and run errors.
- **Docker Sandbox**: Non-root execution, CPU/memory/PID caps, `networkMode: none` during lint/test/build, timeout enforcement, and container cleanup.
- **Auto-Pause on Auth Failure & Kill Switch**: `GITHUB_AUTH_ERROR` automatically sets `project.isActive = false` and notifies the project owner; global and per-project kill switches halt execution between pipeline stages.
