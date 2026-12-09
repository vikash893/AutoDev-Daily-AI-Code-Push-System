# AutoDev — Autonomous AI GitHub Development Platform (PS 08)

AutoDev is an AI-powered software engineering platform where developers connect their GitHub accounts, manage `tasks.json` backlogs or natural-language coding tasks across one or multiple repositories, and let an autonomous Gemini AI pipeline plan, implement, independently review, sandbox-verify, and prepare Pull Requests for human approval.

## Tech Stack

- **Frontend (`@autodev/web`)**: React 19, React Router 7, Vite 6, Axios, Recharts, custom dark/light design system (`apps/web/src/style.css`).
- **Backend API (`@autodev/api`)**: Node.js 22+, Express 4, Mongoose 9 (MongoDB), Zod, `bcryptjs`, `jsonwebtoken`, Helmet, CORS, `express-rate-limit`, SSE streaming.
- **AI Microservice (`@autodev/ai`)**: Express 4, `@google/generative-ai` (auto-discovers compatible Gemini models for the configured API key), Zod output validation.
- **Standalone Worker (`@autodev/worker`)**: BullMQ + Redis + Dockerode / `execa` + `simple-git` + Octokit for optional containerized execution.
- **Shared Packages**: `@autodev/shared` (AES-256-GCM encryption, HMAC signed OAuth state, unified diff, errors/enums) and `@autodev/contracts` (Zod contracts).

## Architecture

1. **Web (`http://localhost:5173`)** communicates with **API (`http://localhost:4000/api/v1`)** via Vite's `/api` proxy (JWT bearer + HTTP-only cookie) and **Server-Sent Events** for live execution logs.
2. **API** encrypts GitHub tokens and per-user Gemini API keys with **AES-256-GCM**, persists 15 MongoDB collections, schedules recurring/roadmap runs, and delegates AI calls to **AI Service (`http://localhost:4001`)** through a round-robin circuit-breaking load balancer.
3. **Autonomous 8-Step Pipeline**: `TASK_ANALYSIS` → `REPO_ANALYSIS` → `CODE_GENERATION` → `CODE_REVIEW` (independent reviewer) → `TESTING` (isolated stripped-env sandbox) → `AUTO_FIX` (bounded retries) → `FINAL_REVIEW` → `GITHUB_DELIVERY` (only after explicit human approval, defaulting to Draft PR on a dedicated `autodev/*` branch).

## Features

- [x] Multi-provider Auth: Email/Password (+ forgot/reset password), GitHub OAuth, Google OAuth, account linking.
- [x] Live GitHub Integration: OAuth & Personal Access Token, multi-repo sync, search/filter, branches/trees/files/commits inspector, non-destructive Git Data API PR delivery.
- [x] AI Task Workspace: Single & multi-repository tasks with per-repo base branch & isolated subtask context.
- [x] `tasks.json` Backlog Editor & AI Backlog Generator: Schema validation, DFS dependency cycle detection, Draft PR sync.
- [x] Autonomous 8-Step Agent Pipeline + Independent Review + Isolated Verification Sandbox + Auto-Fix Retry Loop.
- [x] Persistent Scheduler: Recurring intervals (`minutes`, `hours`, `days`) and multi-day roadmaps with pause/resume/cancel/trigger & duplicate-run locking.
- [x] Observability & Analytics: Live SSE logs with search/download, unified & side-by-side diff viewer, Recharts throughput & token/cost analytics (`/analytics`).
- [x] Safety & Admin Controls: Global kill switch, per-repository pause/resume, file/line/forbidden-path limits, secret leak scanner, HMAC-verified GitHub webhooks (`/api/v1/webhooks/github`), Admin panel (`/admin`).

## Local Setup

```powershell
# 1. Install workspace dependencies
npm install

# 2. Configure environment variables
Copy-Item .env.example .env
# Edit .env with your MONGODB_URI, JWT_SECRET, ENCRYPTION_KEY, and optional GOOGLE_AI_API_KEY / OAuth keys

# 3. (Optional) Start MongoDB & Redis via Docker
docker compose -f infrastructure\docker\docker-compose.yml up -d

# 4. Seed demo data (1 admin, 2 developers, 2 repos, 15 tasks, past runs & logs)
npm run seed

# 5. Start Web (5173), API (4000), and AI (4001)
npm run dev
```

### Useful Commands

- `npm run dev` — Start Web (`5173`), API (`4000`), and AI (`4001`) concurrently.
- `npm run seed` — Populate idempotent demo accounts, repositories, tasks, executions, and schedules.
- `npm run build` — Build production frontend bundle (`apps/web/dist`).
- `npm test` — Run all unit & integration tests across `@autodev/ai`, `@autodev/api`, and `@autodev/worker`.
- `npm run lint` — Run ESLint across the monorepo.

## Test Credentials (from `npm run seed`)

| Role | Email | Password |
| :--- | :--- | :--- |
| Admin | `admin@demo.com` | `Admin@123!` |
| Developer (Owner) | `dev@demo.com` | `Developer@123!` |
| Developer (Owner) | `maya@demo.com` | `Developer@123!` |

## API Documentation

A complete Postman collection is available at [docs/postman_collection.json](docs/postman_collection.json) (and OpenAPI spec at [apps/api/openapi.yaml](apps/api/openapi.yaml)).

| Area | Endpoints |
| :--- | :--- |
| Auth | `POST /api/v1/auth/register`, `POST /login`, `POST /logout`, `GET /me`, `POST /forgot-password`, `POST /reset-password`, `GET /github/start`, `GET /google/start` |
| GitHub & Repos | `GET /api/v1/github/status`, `POST /connect-token`, `DELETE /disconnect`, `GET /api/v1/repositories`, `POST /sync`, `POST /bulk-select`, `GET /:id/branches`, `GET /:id/tree`, `GET /:id/contents`, `GET /:id/commits`, `GET/PUT /:id/backlog`, `POST /:id/backlog/generate`, `POST /:id/pause`, `POST /:id/resume` |
| Tasks & Pipeline | `GET/POST /api/v1/tasks`, `GET /api/v1/tasks/:id`, `POST /:id/retry`, `POST /:id/cancel`, `POST /executions/:executionId/approve`, `POST /executions/:executionId/retry`, `GET /executions/:executionId/stream` (SSE) |
| Schedules | `GET/POST /api/v1/schedules`, `GET /:id`, `POST /:id/pause`, `POST /:id/resume`, `POST /:id/cancel`, `POST /:id/trigger` |
| Dashboard & Settings | `GET /api/v1/dashboard/overview`, `GET /api/v1/dashboard/analytics`, `PATCH /api/v1/settings/profile`, `PUT /gemini`, `POST /gemini/test`, `PATCH /preferences` |
| Admin & Webhooks | `GET /api/v1/admin/overview`, `PATCH /limits`, `POST /kill-switch`, `POST /repositories/:id/toggle-active`, `POST /executions/:id/cancel`, `POST /api/v1/webhooks/github` |

## Known Limitations

- Live Gemini AI generation, GitHub OAuth/PAT syncing, and GitHub webhook events require valid credentials in `.env` (or per-user keys in **Settings**).
- The API's built-in isolated sandbox runs stripped-environment `node --check`, JSON parsing, bracket/string structural validation, secret scanning, and trivial-test detection; full `npm ci` / container execution requires Docker with `@autodev/worker` enabled (`USE_BULLMQ_WORKER=true`).
