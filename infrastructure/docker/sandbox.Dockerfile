FROM node:22-bookworm-slim

ENV CI=true
WORKDIR /workspace

RUN mkdir -p /workspace /tmp \
    && chown -R 1000:1000 /workspace /tmp

USER 1000:1000
CMD ["node", "--version"]
