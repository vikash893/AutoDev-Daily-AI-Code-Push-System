# AutoDev Development Prompts Log (`PROMPTS.md`)

Key architectural and implementation prompts used to build AutoDev:

1. **Monorepo & Contracts Scaffold** — Defined `@autodev/shared` (AES-256-GCM crypto, HMAC state, unified diff, errors, enums) and `@autodev/contracts` (Zod task, patch, run, job schemas).
2. **Multi-Provider Authentication** — Implemented email/password (`bcryptjs` + JWT + HTTP-only cookie), GitHub OAuth, Google OAuth, password recovery tokens (SHA-256 hashed), and account linking.
3. **GitHub API & Non-Destructive Delivery** — Built `github.service.js` to sync repositories, inspect branches/trees/files/commits, verify remote SHA conflicts, and create atomic Git Data API commits + Draft/Ready Pull Requests with protected-branch guards.
4. **Gemini AI Microservice (`apps/ai`)** — Built dynamic Gemini model discovery, structured JSON extraction, task analyzer, code generator (create/edit/replace), independent code reviewer, delivery summarizer, and AI `tasks.json` backlog generator.
5. **8-Step Autonomous Pipeline & Sandbox** — Implemented `agentRunner.service.js` and `sandbox.service.js` with path isolation, forbidden-path blocking, secret leak scanning, stripped-env `node --check` subprocesses, trivial-test heuristics, and bounded auto-fix retry loops.
6. **Persistent Scheduler & Multi-Day Roadmaps** — Built MongoDB-backed interval (`minutes`/`hours`/`days`) and multi-stage roadmap scheduling with distributed lock deduplication and retry support.
7. **Live SSE Telemetry & Observability UI** — Added `/api/v1/tasks/executions/:executionId/stream` SSE streaming, unified/side-by-side `DiffViewer`, searchable/downloadable terminal logs, Recharts analytics (`/analytics`), and `tasks.json` backlog editor with dependency cycle detection.
8. **Admin Controls, Kill Switch & Webhooks** — Added `PlatformConfig` global limits, emergency kill switch, per-repository pause/resume, HMAC-verified `/api/v1/webhooks/github`, and `apps/api/scripts/seed.js`.
