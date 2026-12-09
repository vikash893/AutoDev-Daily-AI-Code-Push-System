# AutoDev — Daily AI Code Push System

AutoDev is an AI-powered autonomous code execution platform that turns high-level engineering goals into **time-bound subtasks**, validates code changes inside isolated sandboxes, and opens verified **GitHub Pull Requests** on schedule.

## Architecture

- **`apps/web`** — React + Vite dashboard UI (Landing Page, Projects + Pause/Reviewer/PR Sync, Tasks + Gemini Time-Bound Divider, Runs + 3-Tab Live Log/Diff/Checks Drawer, Notifications Bell, Analytics, Gemini API Key Settings & Admin Control Plane).
- **`apps/api`** — Express + Mongoose REST API, JWT + RBAC (`owner`, `reviewer`, `admin`), AES-256-GCM encryption for GitHub PATs and Gemini API keys, BullMQ producer, SSE streaming, GitHub webhooks, `tasks.json` repo sync, and `/api/v1/internal/*` worker endpoints.
- **`apps/ai`** — Express AI gateway supporting **Google Gemini (`gemini-2.0-flash`)**, OpenAI, Anthropic, and `mock` mode with schema repair retry and trivial-test detection.
- **`apps/worker`** — Autonomous execution worker + scheduler polling scheduled tasks (`scheduledAt`) and cron schedules, cloning repositories via `simple-git`, building budgeted context, validating/applying patches, running lint/test/build verification, retrying failures up to 2 times, scanning diffs for secrets, and opening GitHub PRs via Octokit.
- **`packages/contracts`** — Shared Zod schemas (`task.schema.js`, `run.schema.js`, `job.schema.js`, `patch.schema.js`).

## Requirements

- Node.js 22+
- npm 10+
- MongoDB 7+ (`localhost:27017`)
- Redis 7+ (`localhost:6379`)
- Docker Desktop (recommended for containerized execution; set `ALLOW_UNSAFE_LOCAL_SANDBOX=true` only for local non-Docker development)

## Quick Start

```powershell
npm install
Copy-Item .env.example .env
# Start MongoDB & Redis (e.g. Docker Compose or local/WSL services)
docker compose -f infrastructure\docker\docker-compose.yml up -d mongodb redis
npm run seed
npm run dev:all
```

- **Web Dashboard**: http://localhost:5173
- **Backend API**: http://localhost:4000/health
- **AI Service**: http://localhost:4001/health

## Gemini Time-Bound PR Workflow

1. Open **Settings** -> paste your **Google Gemini API Key** (encrypted AES-256-GCM on the API server, or set `GOOGLE_AI_API_KEY` in `.env` with `AI_PROVIDER=gemini`) and connect your **GitHub PAT**.
2. Create a **Project** with your repository owner/name, verification commands (`installCommand`, `lintCommand`, `testCommand`, `buildCommand`), autonomy (`PR_ONLY`, `DRY_RUN`, or `AUTO_MERGE_IF_GREEN`), and daily budget.
3. Open **Tasks** -> click **Gemini Time-Bound Split**, enter your main objective, pick **Daily**, **Interval**, or **Window** mode, and optionally check **Commit tasks.json to GitHub**.
4. Ensure `ENABLE_SCHEDULER=true` and `SCHEDULER_MODE=worker` in `.env`; the worker polls due subtasks every 15s (`SCHEDULER_POLL_INTERVAL_MS=15000`), verifies every patch before push, and opens scheduled PRs automatically.

## Seeded Test Credentials (`npm run seed`)

| Role | Email | Password |
| --- | --- | --- |
| **Admin** | `admin@autodev.local` | `AutoDevAdmin123!` |
| **Owner 1** | `owner1@autodev.local` | `AutoDevOwner123!` |
| **Owner 2** | `owner2@autodev.local` | `AutoDevOwner123!` |
| **Reviewer** | `reviewer@autodev.local` | `AutoDevReviewer123!` |

## Scripts & Verification

- `npm run seed` — Seed demo users (admin, owners, reviewer), projects, 15 tasks, 10 runs with logs/diffs, and notifications
- `npm run dev:all` — Run `web`, `api`, `ai`, and `worker` concurrently
- `npm run build` — Build `@autodev/web` production bundle
- `npm run test --workspace=@autodev/ai` — Run AI service unit tests
- `npm run test --workspace=@autodev/api` — Run API unit/route tests
- `npm run test --workspace=@autodev/worker` — Run Worker unit & integration tests
- `npm run lint` — ESLint across the entire monorepo

## Further Reading

- [SPEC.md](SPEC.md)
- [PROMPTS.md](PROMPTS.md)
- [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md)
- [apps/api/README.md](apps/api/README.md)
- [apps/worker/README.md](apps/worker/README.md)
