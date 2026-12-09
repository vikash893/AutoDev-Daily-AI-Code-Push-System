# Setup guide

The repository is managed as an npm workspace. Install dependencies once from
the repository root with `npm install`; do not install each app independently.

Copy `.env.example` to `.env` and set credentials only for services you intend
to connect. MongoDB and Redis are available locally through the Compose file in
`infrastructure/docker`. The web, API, and AI processes can be started together
with `npm run dev`; the idle worker is started separately using
`npm run dev:worker`.

The scaffold does not yet connect the API to MongoDB, process worker jobs, or
perform GitHub writes. Add and test those features before enabling automation.
