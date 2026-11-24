# Project context (for resuming development)

## Purpose
SyncSpace is a real-time collaborative workspace: rich-text pages, whiteboards and Kanban boards
with live cursors, presence, comments, notifications, version history and file uploads.

## Stack
pnpm 9 monorepo · Node 24 · TypeScript 6 (TS 7 not yet supported by typescript-eslint) ·
Next.js 16 / React 19 / Tailwind 4 / Radix (shadcn-style) / Zustand / TanStack Query / Tiptap 3 /
Yjs · Express 5 / Socket.IO 4.8 / Zod 4 / pino · PostgreSQL 16 + Prisma 7.10 (driver adapter
`@prisma/adapter-pg`, client generated to `apps/api/src/generated`) · Redis 7 · Vitest 5,
Supertest, Playwright 1.65.

## Layout
```
apps/api          Express API + Socket.IO + Yjs engine (src/realtime/yjs), Prisma schema/migrations/seed,
                  test/ (Vitest), scripts/load-test.ts, Dockerfile, railway.json
apps/web          Next.js App Router (src/app), components (editor, whiteboard, kanban, shell, ui), lib
                  (api client, auth store, socket, collab hook, queries, realtime hooks), Dockerfile
packages/shared   Zod schemas, enums/role helpers, DTOs, socket contracts, fractional positions
packages/collab-client  SocketIOProvider (Yjs over Socket.IO) — used by web and API tests
e2e               Playwright specs (multi-user)
infra             Caddyfile, Postgres init (creates syncspace_test DB)
docs              DEPLOYMENT, OPERATIONS, PORTFOLIO, screenshots
```

## Local environment
* Docker Compose: Postgres on **5433** (5432 is taken by a host install on the original machine), Redis on 6379.
* DBs: `syncspace` (dev) and `syncspace_test` (tests; migrated automatically by Vitest global setup).
* Env files: `apps/api/.env` (from `.env.example`), `apps/web/.env.local`.
* Dev servers: `pnpm dev` (web 3000, api 4000) or `.claude/launch.json` (`api`, `web`).
* Demo users from `pnpm db:seed`: `ada@demo.syncspace.test` / `grace@demo.syncspace.test`, password `DemoPass123`.

## Commands
| Task | Command |
|---|---|
| install (also runs `prisma generate`) | `pnpm install` |
| infra up | `pnpm db:up` |
| migrate (dev, creates migrations) | `pnpm --filter @syncspace/api exec prisma migrate dev --name <name>` (always pass `--name`; without it the CLI prompts and hangs non-interactive shells) |
| apply migrations | `pnpm db:deploy` |
| all checks | `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build` |
| E2E | `pnpm e2e` (reuses running dev servers) |
| load test | `pnpm --filter @syncspace/api load-test -- --clients 60 --docs 3 --seconds 15 --rate 5` |

## Gotchas
* Shared packages are consumed from `dist/` — rebuild them (`pnpm --filter @syncspace/shared build`) after changing them; `pnpm dev` does it once at start and then watches.
* Next.js `rewrites()` and `NEXT_PUBLIC_*` are build-time: Docker/Vercel builds need `API_INTERNAL_URL` and `NEXT_PUBLIC_SOCKET_URL` at build.
* Zustand selectors must return stable references (use the helpers in `lib/presence-store.ts`).
* Yjs field names are shared contracts: page fragment `default`, whiteboard map `shapes`.
* Prisma 7: `prisma.config.ts` holds the datasource URL (falls back to a placeholder for codegen).

## State
All 22 roadmap phases implemented and verified; see `PROGRESS.md` for test evidence and
`TODO.md` for limitations/next steps.
