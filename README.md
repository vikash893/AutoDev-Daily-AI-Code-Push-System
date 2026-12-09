# AutoDev — Autonomous AI GitHub Development Platform

AutoDev is an AI-powered software engineering platform where developers connect their GitHub accounts, select one or multiple repositories, describe coding tasks in natural language, and let an autonomous Gemini AI pipeline plan, implement, independently review, sandbox-test, and prepare clean GitHub pull requests for human approval.

## Core Capabilities

- **Multi-Provider Authentication:** GitHub OAuth, Google OAuth, and Email/Password registration, login, password recovery, and account linking.
- **Live GitHub Integration:** OAuth and encrypted Personal Access Token support, multi-repository sync, search & filtering, live branch/tree/file/commit browsing, and non-destructive Git Data API commits & Pull Requests.
- **8-Step Autonomous AI Pipeline:** Task Analysis → Repository Inspection → Gemini Code Generation → Independent AI Code Review → Isolated Verification Sandbox → Automatic Fix Retries → Final Diff Summary → Developer Approval & GitHub Delivery.
- **Persistent Task Scheduler:** Recurring interval execution (minutes, hours, days) and multi-stage development roadmaps backed by MongoDB locking with duplicate-run prevention and retry support.
- **Security Guardrails:** AES-256-GCM credential encryption at rest, signed HMAC OAuth state validation, rate limiting, protected-branch push guards, secret leak scanning, and isolated verification subprocesses.

## Requirements

- Node.js 22+ and npm 10+
- MongoDB (local or MongoDB Atlas; Docker Compose provided)
- Redis (optional — required only if running the standalone `@autodev/worker` Docker execution daemon)

## Quick Start

```powershell
npm install
Copy-Item .env.example .env
# Optional: start MongoDB & Redis via Docker
docker compose -f infrastructure\docker\docker-compose.yml up -d
npm run dev
```

Services launched by `npm run dev`:
- Web UI: `http://localhost:5173`
- Backend REST API: `http://localhost:4000` (`GET /health`)
- Gemini AI Microservice: `http://localhost:4001` (`GET /health`)

Configure `GOOGLE_AI_API_KEY` in `.env` (or save an encrypted personal Gemini API key inside **Settings → GitHub & Gemini AI**).

## Useful Commands

- `npm run dev` — start Web, API, and AI services together
- `npm run dev:worker` — start optional standalone BullMQ + Docker worker
- `npm run build` — build production frontend bundle (`apps/web/dist`)
- `npm test` — run all workspace tests (`@autodev/ai`, `@autodev/api`, `@autodev/worker`)
- `npm run lint` — run ESLint across the monorepo

See [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md) for environment variable configuration and database setup details.
