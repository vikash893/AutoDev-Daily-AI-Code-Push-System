# AutoDev

AutoDev is a full-stack, AI-powered autonomous software engineering platform organized as an npm workspace monorepo.

## Architecture

- **`apps/web`** — React + Vite dashboard UI (Overview, Projects, Tasks + AI Backlog Generator, Runs + Live SSE Log Stream, Analytics, Settings & Admin Kill Switch).
- **`apps/api`** — Express + Mongoose REST API, JWT authentication, AES-256-GCM GitHub token encryption, BullMQ job producer, SSE log streaming, GitHub webhooks, and authenticated `/api/v1/internal/*` worker endpoints.
- **`apps/ai`** — Express AI service supporting OpenAI, Anthropic, Gemini, and `AI_PROVIDER=mock` for task backlog generation and schema-validated code patch generation.
- **`apps/worker`** — Autonomous execution engine consuming BullMQ jobs, cloning repositories via `simple-git`, building budgeted context, validating/applying atomic patches, running checks in Docker containers, retrying failures, scanning for secrets, and opening GitHub PRs via Octokit.
- **`packages/contracts`** — Shared Zod schemas (`task.schema.js`, `run.schema.js`, `job.schema.js`, `patch.schema.js`).

## Requirements

- Node.js 22 or newer
- npm 10 or newer
- Docker Desktop (for MongoDB, Redis, and isolated worker sandboxes)

## Install and Run

```powershell
npm install
Copy-Item .env.example .env
docker compose -f infrastructure\docker\docker-compose.yml up -d mongodb redis
npm run dev:all
```

Or start the core services (`web`, `api`, `ai`) with `npm run dev` and the worker separately with `npm run dev:worker`.

- Web Dashboard: http://localhost:5173
- Backend API: http://localhost:4000/health
- AI Service: http://localhost:4001/health

To bring up the full containerized stack (`mongodb`, `redis`, `ai`, `api`, `worker`):

```powershell
docker compose -f infrastructure\docker\docker-compose.yml up --build -d
```

## Useful Commands

- `npm run dev:all` — run `web`, `api`, `ai`, and `worker` concurrently
- `npm run build` — build the web application (`@autodev/web`)
- `npm test` — run tests across all workspaces
- `npm run lint` — lint JavaScript and JSX across the monorepo
- `docker compose -f infrastructure\docker\docker-compose.yml down` — stop services

See [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md), [apps/api/README.md](apps/api/README.md), [apps/api/openapi.yaml](apps/api/openapi.yaml), and [apps/worker/README.md](apps/worker/README.md) for detailed documentation.
