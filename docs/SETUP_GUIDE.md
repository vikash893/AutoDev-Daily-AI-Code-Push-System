# Setup guide

The repository is managed as an npm workspace. Install dependencies once from
the repository root with `npm install`; do not install each app independently.

Copy `.env.example` to `.env` and set credentials only for services you intend
to connect. MongoDB and Redis are available locally through the Compose file in
`infrastructure/docker`. The web, API, and AI processes can be started together
with `npm run dev`; the execution worker is started separately using
`npm run dev:worker`.

The worker expects the internal task/run/log API documented in
`apps/worker/README.md`. The API scaffold does not implement that contract or
connect to MongoDB yet. Configure an explicit repository allowlist; worker
branch pushes are disabled unless `DRY_RUN=false` is set.
