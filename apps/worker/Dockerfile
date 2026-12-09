FROM node:22-alpine AS base

RUN apk add --no-cache git ca-certificates

WORKDIR /app

# Copy workspace manifests first for layer caching
COPY package.json package-lock.json ./
COPY apps/worker/package.json ./apps/worker/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/config/package.json ./packages/config/package.json

RUN npm ci --workspace=@autodev/worker --workspace=@autodev/contracts --omit=dev

# Copy shared contracts and worker implementation
COPY packages/contracts ./packages/contracts
COPY packages/shared ./packages/shared
COPY apps/worker ./apps/worker

# Create isolated workspace directory
RUN mkdir -p /tmp/autodev-workspaces && chmod 0755 /tmp/autodev-workspaces

ENV NODE_ENV=production
ENV WORKSPACE_ROOT=/tmp/autodev-workspaces

WORKDIR /app/apps/worker

CMD ["node", "src/runner.js"]
