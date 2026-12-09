# AutoDev API

Express backend for authentication, GitHub connection, project/task management,
run dispatch, and administration. The API does not execute repository jobs or
generate code; it queues run records for the worker and calls the AI service
for backlog generation.

## Setup

From the monorepo root:

```powershell
npm install
Copy-Item .env.example .env
```

Set `MONGODB_URI`, `REDIS_URL`, a random `JWT_SECRET` of at least 32 characters,
and a `GITHUB_TOKEN_ENCRYPTION_KEY` containing exactly 32 random bytes encoded
as base64 or 64 hexadecimal characters. For example, generate a base64 key
with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`.
Set `GITHUB_WEBHOOK_SECRET` before registering the `/api/v1/webhooks/github`
webhook. `ADMIN_EMAILS` is a comma-separated allowlist applied at registration.

Start the API with `npm run dev --workspace @autodev/api`; it listens on
`API_PORT` (default 4000). The API expects MongoDB and Redis to be available.
For a containerized deployment, provide the secrets above and run
`docker compose -f infrastructure/docker/docker-compose.yml up --build api`.
`AI_SERVICE_URL` configures the separate provider-independent AI module; its
backlog-generation route must return `{ "tasks": [...] }` or
`{ "data": { "tasks": [...] } }`.

Run API tests with `npm run test --workspace @autodev/api`. See
[openapi.yaml](./openapi.yaml) for the HTTP API description.

## Security and integration boundaries

- Send JWTs as `Authorization: Bearer <token>`. Project routes only expose
  projects owned by the authenticated user; administrator routes require the
  `admin` role.
- GitHub credentials are authenticated before storage and encrypted at rest
  with AES-256-GCM. The API never includes them in project or user responses.
  Use the minimum GitHub permissions needed for repository metadata and
  branch discovery. Any worker that opens pull requests needs a separately
  reviewed permission set.
- The internal AI patch contract is a service-to-service concern and is not
  mounted as a public API route. The worker execution pipeline and AI code
  generation engine are intentionally not implemented here.
- GitHub webhook requests are checked against the raw request body using
  HMAC-SHA-256 and `GITHUB_WEBHOOK_SECRET`.
- The shared run contract includes the `cancelled` terminal state to represent
  the required run-cancellation API.
