# syntax=docker/dockerfile:1.7
# SyncSpace web (Next.js standalone). Build context: repository root.
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /repo

FROM base AS build
# Both values are baked in at build time: NEXT_PUBLIC_* is inlined into the client bundle and
# rewrites() (which uses API_INTERNAL_URL) is compiled into the routes manifest.
# Empty socket URL = same origin (reverse proxy).
ARG NEXT_PUBLIC_SOCKET_URL=""
ARG API_INTERNAL_URL="http://api:4000"
ENV NEXT_PUBLIC_SOCKET_URL=$NEXT_PUBLIC_SOCKET_URL API_INTERNAL_URL=$API_INTERNAL_URL NEXT_OUTPUT=standalone
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/collab-client/package.json packages/collab-client/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @syncspace/web...
COPY packages packages
COPY apps/web apps/web
RUN pnpm --filter @syncspace/shared build && pnpm --filter @syncspace/collab-client build \
 && pnpm --filter @syncspace/web build

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN groupadd --system app && useradd --system --gid app app
COPY --from=build --chown=app:app /repo/apps/web/.next/standalone ./
COPY --from=build --chown=app:app /repo/apps/web/.next/static ./apps/web/.next/static
USER app
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
