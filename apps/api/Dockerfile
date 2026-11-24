# syntax=docker/dockerfile:1.7
# SyncSpace API — multi-stage build. Build context: repository root.
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /repo

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/collab-client/package.json packages/collab-client/
COPY apps/api/package.json apps/api/prisma.config.ts apps/api/
# The schema is needed by the postinstall `prisma generate`.
COPY apps/api/prisma apps/api/prisma
RUN pnpm install --frozen-lockfile --filter @syncspace/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @syncspace/shared build \
 && pnpm --filter @syncspace/api build \
 && pnpm deploy --filter @syncspace/api --prod /out

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=4000
WORKDIR /app
RUN groupadd --system app && useradd --system --gid app --home /app app \
 && mkdir -p /app/uploads && chown app:app /app/uploads
COPY --from=build --chown=app:app /out /app
USER app
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s CMD node -e "fetch('http://localhost:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrations run as a separate release step (see docs/DEPLOYMENT.md); `start:migrate` does both.
CMD ["node", "dist/index.js"]
