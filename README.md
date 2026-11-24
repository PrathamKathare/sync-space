# SyncSpace

A real-time collaborative workspace — documents, whiteboards and Kanban boards that update live
across every browser, with live cursors, presence, comments, notifications and version history.

![Collaborative editor with a remote user's live cursor](docs/screenshots/editor-live-cursor.jpg)

| Whiteboard (synced shapes, notes, pointers) | Kanban (live drag-and-drop) |
|---|---|
| ![Whiteboard](docs/screenshots/whiteboard.jpg) | ![Kanban](docs/screenshots/kanban.jpg) |

## Features

- **Accounts** — email/password (argon2id), JWT access tokens + rotating refresh tokens with reuse detection, session list & revoke, Google OAuth (when configured).
- **Workspaces** — create/rename/delete, invitations by email (single-use, expiring links), roles `OWNER / ADMIN / MEMBER / GUEST`, ownership transfer, workspace switching.
- **Documents** — nested page tree with drag-and-drop, private pages, per-user sharing (`EDITOR / COMMENTER / VIEWER`), trash & restore, full-text search (Ctrl/⌘ K).
- **Rich text** (Tiptap 3) — headings, bold/italic/underline/strike, lists, checklists, quotes, code blocks, links, images, tables, keyboard shortcuts, collaborative undo.
- **Real-time collaboration** (Yjs CRDT) — conflict-free concurrent editing, live cursors & selections with names/colours, offline edits (IndexedDB) that sync on reconnect.
- **Presence** — who's online in the workspace and in each document, multi-tab aware, last seen.
- **Comments** — threads anchored to selected text, replies, @mentions, resolve/reopen.
- **Version history** — automatic + named snapshots, preview, restore (restoring never deletes history).
- **Notifications** — invitations, comments, replies, mentions, shares, assignments; real-time + unread state.
- **Whiteboard** — pen, shapes, arrows, sticky notes, text, eraser, pan/zoom, undo, live pointers.
- **Kanban** — columns & cards, drag-and-drop, assignees, labels, due dates, live updates.
- **Files** — secure uploads (type allowlist + magic-byte sniffing, size limits), images in pages, workspace file browser.
- **Activity feed**, dark mode, audit log.

## Architecture at a glance

```
Browser (Next.js 16 / React 19 / Tiptap / Yjs)
   │  REST  /api/*  (same-origin via Next rewrites)        WebSocket (Socket.IO, JWT)
   ▼                                                        ▼
Express 5 API  ── modular monolith ──  Socket.IO + Yjs sync engine (custom provider)
   │ Prisma 7                                    │ Redis adapter + yjs fan-out + presence
   ▼                                             ▼
PostgreSQL 16 (durable truth incl. Yjs log)    Redis 7 (coordination only)
```

Full details: [ARCHITECTURE.md](ARCHITECTURE.md) · decisions: [DECISIONS.md](DECISIONS.md) ·
deployment: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · operations: [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Tech stack

Next.js 16, React 19, TypeScript 6, Tailwind CSS 4, shadcn/ui-style components (Radix), Zustand,
TanStack Query, Tiptap 3, Yjs · Node 24, Express 5, Socket.IO 4.8, Zod 4, pino · PostgreSQL 16,
Prisma 7 · Redis 7 (`@socket.io/redis-adapter`) · Vitest, Supertest, Playwright · Docker, Caddy,
GitHub Actions, Vercel/Railway configs.

## Getting started (local)

Prerequisites: Node 22+ (24 recommended), pnpm 9, Docker.

```bash
pnpm install
pnpm db:up                                   # Postgres on :5433, Redis on :6379
cp apps/api/.env.example apps/api/.env       # then set JWT_ACCESS_SECRET (see comment in file)
cp apps/web/.env.example apps/web/.env.local
pnpm db:deploy                               # apply migrations
pnpm db:seed                                 # optional demo data (see below)
pnpm dev                                     # web http://localhost:3000 · api http://localhost:4000
```

Demo accounts created by the seed (local only): `ada@demo.syncspace.test` and
`grace@demo.syncspace.test`, password `DemoPass123`. Open the same page as each user in two
different browsers (or one normal + one private window) to see real-time collaboration.

## Testing

| Command | What it runs |
|---|---|
| `pnpm test` | Vitest: shared unit tests, web unit tests, API integration tests (Supertest + real Postgres), Socket.IO/Yjs collaboration tests, and a **2-process multi-instance test** with Redis and a hard-crash recovery scenario |
| `pnpm e2e` | Playwright: two users in separate browser contexts editing together (cursors, presence, comments + mentions, version restore), persistence, outsider isolation, live Kanban |
| `pnpm --filter @syncspace/api load-test -- --clients 60 --docs 3 --seconds 15 --rate 5` | Real-time load test (latency percentiles + convergence check) |
| `pnpm lint` · `pnpm typecheck` · `pnpm format:check` | Static checks |

Latest results (2026-11-24): 47 unit/integration tests and 3 E2E scenarios passing; load test with
60 clients / 280 edits·s⁻¹: p50 28 ms, p95 54 ms, p99 68 ms, 0 lost deliveries, 0 diverged replicas.

## Project structure

```
apps/api            Express + Socket.IO API (auth, workspaces, documents, comments, versions,
                    notifications, boards, files, activity, health) and the Yjs sync engine
apps/web            Next.js app (App Router)
packages/shared     Zod schemas, DTO types, socket event contracts, ordering helpers
packages/collab-client  Socket.IO Yjs provider (used by the web app *and* the API tests)
e2e                 Playwright specs
infra               Caddy config, Postgres init
docs                Deployment, operations, portfolio notes, screenshots
```

## Configuration

All variables are documented in [`apps/api/.env.example`](apps/api/.env.example),
[`apps/web/.env.example`](apps/web/.env.example) and [`.env.prod.example`](.env.prod.example).
Optional integrations activate only when configured: Google OAuth, S3-compatible storage
(AWS S3 / Supabase Storage / R2 / MinIO), SMTP email, Sentry, Prometheus metrics token.

## Known limitations

See [TODO.md](TODO.md). Highlights: comments are anchored by quoted text (not CRDT-tracked
ranges); no password-reset email flow; whiteboard is SVG (fine for hundreds, not tens of
thousands, of shapes).

## License

MIT
