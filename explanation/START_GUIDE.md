# SyncSpace — Start Guide

This guide shows you how to install, run, stop, restart and fix SyncSpace on your computer.
Every command here is real: it comes from the `scripts` sections of the project's `package.json`
files or from standard tools (Docker, Git, PowerShell).

> All commands are written for **PowerShell on Windows**. Run them from the project folder unless
> a step says otherwise.

---

## 1. What runs when SyncSpace runs?

SyncSpace is made of **four running pieces**:

| Piece | What it is | Address on your computer |
|---|---|---|
| **Web app** (frontend) | The website you see (Next.js) | http://localhost:3000 |
| **API** (backend) | The server that stores data and sends live updates (Express + Socket.IO) | http://localhost:4000 |
| **PostgreSQL** | The database (runs inside Docker) | `localhost:5433` |
| **Redis** | A fast helper used for live updates between servers and "who is online" (runs inside Docker) | `localhost:6379` |

PostgreSQL uses port **5433** (not the usual 5432) because the original computer already had
another PostgreSQL using 5432. This is set in `docker-compose.yml`.

---

## 2. Things you must install once

| Tool | Why | How to check it is installed |
|---|---|---|
| **Node.js 22 or newer** (24 recommended) | Runs the JavaScript/TypeScript code | `node -v` |
| **pnpm 9** | Installs packages for this monorepo | `pnpm -v` |
| **Docker Desktop** | Runs PostgreSQL and Redis | `docker --version` |
| **Git** | Saves versions of your code | `git --version` |

If pnpm is missing, install it with npm (which comes with Node.js):

```powershell
npm install -g pnpm@9
```

---

## 3. First-time setup (only once per computer)

### Step 1 — Open the project folder
```powershell
cd C:\programming\Porjects\sync-space
```

### Step 2 — Install all packages
```powershell
pnpm install
```
This installs packages for every part of the project. It also automatically runs
`prisma generate` for the API (the `postinstall` script in `apps/api/package.json`), which creates
the database client code in `apps/api/src/generated/`.

### Step 3 — Create the environment files
Environment files hold settings such as the database address and secret keys.

```powershell
Copy-Item apps\api\.env.example apps\api\.env
```
```powershell
Copy-Item apps\web\.env.example apps\web\.env.local
```

### Step 4 — Create a secret key for logins
The API refuses to start unless `JWT_ACCESS_SECRET` is at least 32 characters long
(checked in `apps/api/src/config/env.ts`). Generate a random one:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Open `apps/api/.env`, find the line starting with `JWT_ACCESS_SECRET=`, and replace the value
with the text the command printed.

### Step 5 — Start Docker Desktop
Open the Docker Desktop app and wait until it says the engine is running.

### Step 6 — Start PostgreSQL and Redis
```powershell
pnpm db:up
```
This runs `docker compose up -d postgres redis`. The first time, Docker downloads the images.
Docker also runs `infra/postgres/init.sql`, which creates a second database called
`syncspace_test` used by the automated tests.

### Step 7 — Create the database tables
```powershell
pnpm db:deploy
```
This runs `prisma migrate deploy`, which applies the SQL files in `apps/api/prisma/migrations/`.

### Step 8 — (Optional) Add demo data
```powershell
pnpm db:seed
```
This runs `apps/api/prisma/seed.ts`. It creates two demo users and a "Demo Workspace":

| Email | Password |
|---|---|
| `ada@demo.syncspace.test` | `DemoPass123` |
| `grace@demo.syncspace.test` | `DemoPass123` |

Running the seed again is safe: it deletes and re-creates only the demo workspace.

---

## 4. Start the project (every day)

```powershell
cd C:\programming\Porjects\sync-space
```
```powershell
pnpm db:up
```
```powershell
pnpm dev
```

`pnpm dev` first builds the two shared packages (`packages/shared` and
`packages/collab-client`), then starts everything at the same time:
- the API with `tsx watch` (restarts automatically when you save a backend file),
- the web app with `next dev` (updates the browser automatically),
- the shared packages in "watch" mode (rebuild automatically when you change them).

Keep this terminal open. Then open **http://localhost:3000** in your browser.

### See real-time collaboration
1. Sign in as Ada in a normal browser window.
2. Sign in as Grace in a **private/incognito window** (so it has separate cookies).
3. Open the same page ("Getting started") in both windows and type. You will see the other
   person's text and cursor appear live.

---

## 5. Stop the project

**Stop the web app and API:** click inside the terminal where `pnpm dev` is running and press
**Ctrl + C**.

**Stop PostgreSQL and Redis:**
```powershell
pnpm db:down
```
This runs `docker compose down`. Your data is **kept** in a Docker volume and returns the next time
you run `pnpm db:up`.

> ⚠️ Do **not** run `docker compose down -v` unless you really want to delete the database. The
> `-v` flag deletes the data volume permanently.

---

## 6. Restart

| You want to restart… | Do this |
|---|---|
| The web app and API | Press **Ctrl + C**, then run `pnpm dev` again |
| Only PostgreSQL and Redis | `docker compose restart postgres redis` |
| Everything | Ctrl + C, then `pnpm db:down`, `pnpm db:up`, `pnpm dev` |

You **must** restart `pnpm dev` after changing `apps/api/.env` or `apps/web/.env.local`, because
settings are read only when the programs start.

---

## 7. Making changes

While `pnpm dev` is running, just save a file and the change appears.

| To change… | Edit |
|---|---|
| Website pages | `apps/web/src/app/` |
| Editor, whiteboard, Kanban, sidebar | `apps/web/src/components/` |
| Colours / theme | `apps/web/src/app/globals.css` |
| Server endpoints | `apps/api/src/modules/<feature>/` |
| Live collaboration engine | `apps/api/src/realtime/` |
| Validation rules shared by frontend and backend | `packages/shared/src/schemas.ts` |
| Database tables | `apps/api/prisma/schema.prisma` |

### Changing the database structure
After editing `apps/api/prisma/schema.prisma`, create a migration (give it a short name that
describes the change):

```powershell
pnpm --filter @syncspace/api exec prisma migrate dev --name describe_your_change
```

This creates a new folder in `apps/api/prisma/migrations/`, applies it to your database, and
regenerates the Prisma client.

### Adding a new package (library)
```powershell
pnpm --filter @syncspace/web add package-name
```
Use `@syncspace/api` instead of `@syncspace/web` for a backend library.

---

## 8. Checking your work (tests and quality checks)

These commands are defined in the root `package.json`.

| Command | What it does | Needs running |
|---|---|---|
| `pnpm typecheck` | Checks TypeScript types in every package | nothing |
| `pnpm lint` | Checks code style rules (ESLint) | nothing |
| `pnpm format:check` | Checks formatting (Prettier) | nothing |
| `pnpm format` | Fixes formatting automatically | nothing |
| `pnpm test` | Runs all Vitest tests (47 tests) | `pnpm db:up` |
| `pnpm build` | Builds production versions of everything | nothing |
| `pnpm e2e` | Runs Playwright browser tests (2 users in 2 browsers) | `pnpm db:up` (it starts or reuses the dev servers) |

The first time you run `pnpm e2e`, install the browser Playwright uses:
```powershell
npx playwright install chromium
```

Optional load test (needs the API running):
```powershell
pnpm --filter @syncspace/api load-test -- --clients 60 --docs 3 --seconds 15 --rate 5
```

---

## 9. Saving your work with Git

```powershell
git status
```
```powershell
git add -A
```
```powershell
git commit -m "Describe what you changed"
```

Throw away all changes since your last commit (cannot be undone):
```powershell
git restore .
```

---

## 10. Troubleshooting

### "failed to connect to the docker API" or `pnpm db:up` fails
Docker Desktop is not running. Open it, wait until it is ready, then run `pnpm db:up` again.

### API stops with "Invalid environment configuration … JWT_ACCESS_SECRET must be at least 32 characters"
Your `apps/api/.env` is missing or has a short secret. Repeat **Step 3** and **Step 4**.

### API logs a database connection error (for example `ECONNREFUSED ... 5433`)
PostgreSQL is not running. Run `pnpm db:up`. Check the containers:
```powershell
docker compose ps
```

### Errors about missing tables
The migrations were not applied:
```powershell
pnpm db:deploy
```

### "Port 3000 (or 4000) is already in use"
Another copy of the app is still running (for example in another terminal). Close it, or find
which process uses the port:
```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen | Select-Object OwningProcess
```
Then stop that process (replace `1234` with the number shown):
```powershell
Stop-Process -Id 1234
```

### Login page says "Too many requests, please slow down"
Login and registration are limited to 20 attempts per 15 minutes per IP address
(`apps/api/src/middleware/rateLimit.ts`). Wait 15 minutes, or for local testing add
`AUTH_RATE_LIMIT=1000` to `apps/api/.env` and restart `pnpm dev`.

### The page shows a spinner forever, or "Workspace not found"
- Make sure the API terminal has no red errors and http://localhost:4000/health returns
  `{"status":"ok",...}`.
- Check http://localhost:4000/ready: it shows whether the database and Redis are connected.

### Changes in `packages/shared` don't appear
`pnpm dev` rebuilds the shared packages automatically. If you started only one app by itself,
rebuild them manually:
```powershell
pnpm --filter @syncspace/shared --filter @syncspace/collab-client build
```

### Errors like "Cannot find module '../generated/prisma/client.js'"
The Prisma client was not generated:
```powershell
pnpm --filter @syncspace/api db:generate
```

### Tests fail with database errors
The tests use the `syncspace_test` database, which Docker creates only on the **first** start of
the PostgreSQL volume. Make sure `pnpm db:up` is running. If the test database is missing (for
example the volume existed before), create it:
```powershell
docker compose exec postgres psql -U syncspace -d syncspace -c "CREATE DATABASE syncspace_test OWNER syncspace;"
```

### I want a completely fresh database (deletes all data!)
```powershell
pnpm --filter @syncspace/api db:reset
```
This runs `prisma migrate reset --force`: it drops all tables and re-applies migrations. Then run
`pnpm db:seed` to get the demo data back.

### After pulling new code from Git, things break
```powershell
pnpm install
```
```powershell
pnpm db:deploy
```

---

## 11. Running the production-like setup (optional)

`docker-compose.prod.yml` runs the whole system in Docker: Caddy (web server) → 2 API copies →
the web app, plus PostgreSQL and Redis.

```powershell
Copy-Item .env.prod.example .env.prod
```
Fill in at least `POSTGRES_PASSWORD` and `JWT_ACCESS_SECRET` in `.env.prod`, then:
```powershell
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```
Open http://localhost. Stop it with:
```powershell
docker compose -f docker-compose.prod.yml --env-file .env.prod down
```

For deploying to the internet (Vercel, Railway), read `docs/DEPLOYMENT.md`.
