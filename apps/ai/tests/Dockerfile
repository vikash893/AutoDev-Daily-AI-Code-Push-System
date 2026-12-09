FROM node:22-bookworm-slim

WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/ai/package.json apps/ai/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN npm ci --omit=dev --workspace @autodev/ai --workspace @autodev/contracts --workspace @autodev/shared

COPY packages ./packages
COPY apps/ai ./apps/ai

ENV NODE_ENV=production
EXPOSE 4001

CMD ["node", "apps/ai/src/cluster.js"]
