FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages

RUN npm ci --omit=dev \
    && chown -R node:node /app

USER node
CMD ["node", "apps/worker/src/runner.js"]
