# syntax=docker/dockerfile:1.7
# Tanco Reserve API + worker image. Build from the repo root:
#   docker build -f apps/api/Dockerfile -t tanco-api .
# Run API:     docker run tanco-api
# Run worker:  docker run tanco-api node dist/main.worker.js
# Migrations:  docker run --target=migrate ... (see docker-compose.prod.yml)

FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && apk add --no-cache openssl
WORKDIR /repo

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc* ./
COPY packages/shared/package.json packages/shared/
COPY packages/sdk/package.json packages/sdk/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter @tanco/api... --filter @tanco/shared
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @tanco/shared build && pnpm --filter @tanco/api db:generate && pnpm --filter @tanco/api build

# One-shot migration job (has the Prisma CLI).
FROM build AS migrate
WORKDIR /repo/apps/api
CMD ["npx", "prisma", "migrate", "deploy"]

# Production dependencies only. The Prisma CLI is a dev dependency, so the client generated in the build stage is
# kept (pnpm leaves it in place) and checked here instead of regenerated.
FROM build AS prune
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --prod --filter @tanco/api... --filter @tanco/shared \
 && ls node_modules/.pnpm/@prisma+client*/node_modules/.prisma/client/index.js >/dev/null

FROM node:22-alpine AS runtime
RUN apk add --no-cache openssl tini && addgroup -S app && adduser -S app -G app
ENV NODE_ENV=production PORT=3001
WORKDIR /repo
COPY --from=prune --chown=app:app /repo/node_modules ./node_modules
COPY --from=prune --chown=app:app /repo/packages/shared/package.json ./packages/shared/package.json
COPY --from=prune --chown=app:app /repo/packages/shared/dist ./packages/shared/dist
COPY --from=prune --chown=app:app /repo/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=prune --chown=app:app /repo/apps/api/package.json ./apps/api/package.json
COPY --from=prune --chown=app:app /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=prune --chown=app:app /repo/apps/api/dist ./apps/api/dist
COPY --from=prune --chown=app:app /repo/apps/api/openapi.json ./apps/api/openapi.json
WORKDIR /repo/apps/api
USER app
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
