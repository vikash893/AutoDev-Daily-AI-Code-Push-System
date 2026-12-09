# AutoDev

AutoDev is a JavaScript monorepo scaffold for an AI-assisted development
workspace. The repository contains a React/Vite web app, Express API and AI
service starters, a worker package, shared contracts, and local MongoDB/Redis
services.

## Requirements

- Node.js 22 or newer
- npm 10 or newer
- Docker Desktop (for the local database and queue services)

## Install and run

```powershell
npm install
Copy-Item .env.example .env
docker compose -f infrastructure\docker\docker-compose.yml up -d mongodb redis
npm run dev
```

The web app is available at http://localhost:5173, the API health check at
http://localhost:4000/health, and the AI service health check at
http://localhost:4001/health.

Start the background worker separately with `npm run dev:worker`. The worker
requires a backend internal API contract and Redis; configure
`WORKER_SERVICE_TOKEN`, `BACKEND_API_URL`, and `GITHUB_REPOSITORY_ALLOWLIST` in
`.env`. It runs in dry-run mode by default. See
[apps/worker/README.md](apps/worker/README.md) for the worker API contract,
sandbox configuration, and controls.

## Useful commands

- `npm run build` — build the web application
- `npm test` — run workspace tests
- `npm run lint` — lint JavaScript and JSX
- `docker compose -f infrastructure\docker\docker-compose.yml down` — stop local services

See [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md) for the initial workspace notes.
For backend setup and API documentation, see [apps/api/README.md](apps/api/README.md)
and [apps/api/openapi.yaml](apps/api/openapi.yaml).
