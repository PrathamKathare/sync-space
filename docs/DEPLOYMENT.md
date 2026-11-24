# Deployment guide

SyncSpace ships two deployables — the **API** (Express + Socket.IO, stateful WebSockets) and the
**web app** (Next.js) — plus PostgreSQL and Redis. Nothing has been deployed to a live account
yet: the configurations below are prepared and the Docker images are verified locally
(`docker build` + container smoke tests), but creating cloud accounts, projects and secrets is
left to you.

## Option A — single host with Docker Compose (simplest)

Runs Caddy (TLS + routing) → 2 API replicas → Next.js, with Postgres and Redis.

```bash
cp .env.prod.example .env.prod      # set POSTGRES_PASSWORD, JWT_ACCESS_SECRET, PUBLIC_URL, SITE_ADDRESS
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

* A one-shot `migrate` service runs `prisma migrate deploy` before the API starts.
* Caddy serves everything from one origin: `/api/*` and `/socket.io/*` → API (round-robin,
  health-checked via `/ready`), everything else → Next.js. Set `SITE_ADDRESS=your.domain` for
  automatic HTTPS and set `PUBLIC_URL=https://your.domain` and `COOKIE_SECURE=true`.
* Uploaded files go to the shared `uploads` volume. For more than one host use S3 storage.

## Option B — managed platforms (Vercel + Railway)

### 1. Databases
* **PostgreSQL** — Railway Postgres, Neon, Supabase or RDS. Copy the connection string.
* **Redis** — Railway Redis, Upstash (TLS: `rediss://…`) or ElastiCache.

### 2. API on Railway (or Fly.io / Render / any container host)
* New service from this repo; Railway reads `apps/api/railway.json` (Dockerfile build,
  `prisma migrate deploy` as the pre-deploy step, `/ready` health check, 2 replicas).
* Variables (see `apps/api/.env.example` for all):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | managed Postgres URL |
| `REDIS_URL` | managed Redis URL (**required** for >1 replica) |
| `JWT_ACCESS_SECRET` | 48+ random bytes (`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`) |
| `WEB_ORIGIN` / `APP_URL` | `https://your-web-domain` |
| `COOKIE_SECURE` | `true` |
| `TRUST_PROXY` | `1` (one load balancer in front) |
| `STORAGE_DRIVER` + `S3_*` | `s3` and bucket credentials (container disks are ephemeral) |

* WebSockets: clients connect with the `websocket` transport only, so **no sticky sessions** are
  needed; cross-instance delivery goes through Redis.

### 3. Web on Vercel
* Import the repo, set **Root Directory** to `apps/web`; `apps/web/vercel.json` installs from the
  monorepo root and builds the shared packages first.
* Variables: `API_INTERNAL_URL=https://<your-api-host>` (used by the `/api/*` rewrite — the browser
  stays same-origin, so auth cookies are first-party) and
  `NEXT_PUBLIC_SOCKET_URL=https://<your-api-host>` (WebSockets cannot pass through Vercel rewrites).
* Both values are **build-time** (rewrites are compiled into the routes manifest; `NEXT_PUBLIC_*`
  is inlined), so redeploy after changing them.
* The API's `WEB_ORIGIN` must include the Vercel domain (CORS + Socket.IO + CSRF origin check).

### 4. Optional integrations
| Feature | Configure |
|---|---|
| Google sign-in | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI=https://<web>/api/auth/google/callback` (register this URI in Google Cloud Console) |
| Email (invitations) | `SMTP_URL=smtps://user:pass@smtp.provider.com:465`, `MAIL_FROM` — without it, invite links are logged and shown in the UI |
| Supabase Storage | `STORAGE_DRIVER=s3`, `S3_ENDPOINT=https://<project>.supabase.co/storage/v1/s3`, `S3_REGION=<region>`, keys from Storage → S3 access keys, `S3_FORCE_PATH_STYLE=true` |
| Error tracking | `SENTRY_DSN` |
| Metrics auth | `METRICS_TOKEN` (then scrape `/metrics` with `Authorization: Bearer …`) |

## CI/CD

`.github/workflows/ci.yml` runs on every push/PR: format check, lint, typecheck, all Vitest suites
(with Postgres + Redis service containers, including the 2-process distributed test), production
builds, dependency audit, Playwright E2E, and Docker image builds. Connect Vercel/Railway to the
repository for deploy-on-merge; both platforms gate on their own health checks.

## Release checklist
1. CI green on `main`.
2. Migrations are additive/backwards compatible (old API replicas keep running during rollout).
3. `prisma migrate deploy` runs once per release (Railway pre-deploy / compose `migrate`).
4. Watch `/ready`, error rate and `syncspace_yjs_rejected_total` after the rollout.
