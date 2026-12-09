# AutoDev Setup & Architecture Guide

## 1. Install Dependencies

Install once from the monorepo root (`AutoDev-Daily-AI-Code-Push-System`):

```powershell
npm install
```

## 2. Database & Infrastructure

AutoDev uses MongoDB for persistent storage (`Users`, `ConnectedAccounts`, `GitHubConnections`, `Repositories`, `Tasks`, `TaskRepositories`, `TaskExecutions`, `TaskSchedules`, `AgentRuns`, `CodeReviews`, `TestResults`, `GeneratedChanges`, `Notifications`, and `ActivityLogs`). Mongoose automatically creates collections and indexes on startup.

Option A — Local MongoDB service: ensure MongoDB is listening on `mongodb://127.0.0.1:27017/autodev`.
Option B — Docker Compose:

```powershell
docker compose -f infrastructure\docker\docker-compose.yml up -d
```

## 3. Environment Variables

Copy `.env.example` to `.env` and populate secrets:

- `MONGODB_URI`: MongoDB connection string
- `JWT_SECRET` & `ENCRYPTION_KEY`: Long random secrets (min 12 chars) for JWT signing and AES-256-GCM encryption of OAuth/PAT tokens & Gemini API keys
- `GOOGLE_AI_API_KEY`: Server-side Gemini API key (optional if each user enters their own encrypted Gemini API key in Settings; compatible Gemini versions are detected automatically)
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` / `GITHUB_CALLBACK_URL`: GitHub OAuth App credentials (users can also link GitHub via Personal Access Token in the UI)
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL`: Google OAuth App credentials
- `WORKER_SERVICE_TOKEN` / `INTERNAL_AI_TOKEN`: Shared internal service bearer token between API, AI service, and worker

## 4. Running Services

Start Web (`5173`), API (`4000`), and AI (`4001`):

```powershell
npm run dev
```

To run multi-core clustered API and AI worker processes locally with OS round-robin load balancing:

```powershell
npm run start:cluster
```

To deploy horizontally scaled containers behind the Nginx load balancer (`infrastructure/nginx/nginx.conf`), use:

```powershell
docker compose -f infrastructure\docker\docker-compose.scale.yml up -d --build
```

For multi-node AI load balancing without Docker, set comma-separated upstream URLs in `.env`:
`AI_SERVICE_URLS=http://localhost:4001,http://localhost:4002`

To also run the standalone BullMQ/Docker container worker (`apps/worker`), ensure Redis and Docker are running, configure `GITHUB_REPOSITORY_ALLOWLIST` and `WORKER_SERVICE_TOKEN` in `.env`, and run:

```powershell
npm run dev:worker
```
