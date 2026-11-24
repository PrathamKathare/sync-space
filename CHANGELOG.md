# Changelog

All notable changes, newest first.

## 2026-11-24

### Phase 20–22 — Deployment, monitoring, documentation
* Dockerfiles for API and web (multi-stage, non-root, health check); both images built and smoke-tested.
* `docker-compose.prod.yml`: Caddy → 2 API replicas → Next.js, Postgres, Redis, one-shot migrations.
* Railway (`apps/api/railway.json`) and Vercel (`apps/web/vercel.json`) configs; GitHub Actions CI (format, lint, typecheck, tests with service containers, build, audit, Playwright, Docker builds).
* Docs: README, DEPLOYMENT, OPERATIONS (runbook), PORTFOLIO (resume + interview topics), screenshots.
* Fixes found while containerising: Prisma config required a DB URL for codegen; Next.js rewrites are build-time (API URL is now a build arg); postinstall `prisma generate` ordering in the API image.

### Phase 17–19 — Security, testing, performance
* Rate limiting now fails open with an 800 ms Redis command timeout (verified by stopping Redis) — ADR-013.
* Proactive access-token refresh one minute before expiry (keeps image cookie and sockets valid).
* `effect` (transitive via `@prisma/config`) pinned to a patched release: `pnpm audit --prod` clean.
* Playwright multi-user E2E (3 scenarios), web unit tests, real-time load-test script.
* ESLint (typescript-eslint) + Prettier across the repo; idempotent demo seed.

### Phase 4–16 frontend — Next.js app
* App shell, auth pages, workspace switcher, drag-and-drop page tree, Ctrl/⌘ K search, notifications popover, presence avatars, activity feed, dark mode.
* Collaborative Tiptap editor (toolbar, tables, images, task lists, links, collaborative undo) with live carets; IndexedDB offline cache.
* Comments panel (threads, replies, resolve, @mention autocomplete), version history (preview, restore), share dialog.
* Whiteboard (pen, shapes, arrows, notes, text, eraser, pan/zoom, undo, live pointers) and Kanban (DnD, assignees, labels, due dates).
* Fixed: Zustand selector render loop; whiteboard note focus race; dark-mode invisible ink.

### Phase 1–16 backend
* Monorepo, shared contracts, Prisma schema (17 models) + full-text GIN index.
* Auth with rotating refresh tokens & reuse detection, Google OAuth, sessions, audit log.
* Workspaces, roles, invitations, documents (tree, trash, sharing, search), comments, versions, notifications, boards, uploads, activity, health/metrics.
* Yjs engine over Socket.IO with Postgres update log + compaction, Redis adapter and fan-out, presence.
* Fixed by tests: refresh reuse false positive, premature AUTO versions, durability gap on instance crash (ADR-012).

### Phase 0
* Product/system design — `ARCHITECTURE.md`, `DECISIONS.md`, tracking files.
