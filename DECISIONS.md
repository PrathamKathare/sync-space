# Engineering Decisions (ADR log)

Format: context → decision → alternatives → consequences.

## ADR-001 Modular monolith in a pnpm monorepo
* **Decision**: `apps/api` (Express + Socket.IO), `apps/web` (Next.js), `packages/shared` (Zod schemas + socket contracts).
* **Alternatives**: microservices (separate collab service); Next.js API routes only.
* **Why**: one deployable backend is far simpler to operate; Next.js serverless functions cannot hold WebSockets. Shared Zod schemas keep frontend/backend contracts in lock-step.
* **Consequences**: the collab engine lives in the API process; it scales horizontally through Redis.

## ADR-002 Versions: TypeScript 6.0, ESLint 9, Prisma 7.10
* **Context**: at project start npm `latest` was TypeScript 7.0 (native Go compiler) and Prisma 8.0.0-rc.
* **Decision**: TypeScript 6.0.x because `typescript-eslint` supports `<6.1`; ESLint 9 because `eslint-plugin-react` peer range stops at 9; Prisma 7.10.1 (latest stable; 8 is a release candidate).
* **Consequences**: Prisma 7 requires a driver adapter (`@prisma/adapter-pg`) and `prisma.config.ts`; generated client is emitted into `src/generated/prisma`.

## ADR-003 Yjs over Socket.IO with a custom provider
* **Decision**: implement y-protocols sync + awareness messages over Socket.IO events instead of y-websocket.
* **Alternatives**: y-websocket server (separate WS endpoint, separate auth), Hocuspocus (extra framework), Liveblocks (paid SaaS).
* **Why**: one authenticated connection for everything (presence, notifications, docs), reuse Socket.IO reconnection and the Redis adapter, and full control over authorization per message (read-only roles cannot send updates).
* **Consequences**: we own the protocol code and its tests (`apps/api/test/collab.test.ts`).

## ADR-004 Append-only Yjs update log + compaction in PostgreSQL
* **Decision**: persist merged updates every 400 ms to `YUpdate`; compact into `YSnapshot` under an advisory lock.
* **Alternatives**: snapshot-only writes (lossy on crash, write amplification), storing in Redis (not durable), LevelDB (not shared across instances).
* **Consequences**: multiple instances can write concurrently without coordination (updates are commutative); compaction is safe because it is computed from DB rows, not memory.

## ADR-005 Access token in memory + rotating refresh cookie, same-origin via Next.js rewrites
* **Decision**: REST calls go to `/api/*` on the web origin and are rewritten to the API; refresh token is an `httpOnly SameSite=Lax` cookie; access JWT lives in memory.
* **Alternatives**: tokens in localStorage (XSS-exfiltratable), cross-site cookies with `SameSite=None` (needs CSRF tokens everywhere, blocked by third-party-cookie restrictions).
* **Consequences**: CSRF surface limited to refresh/logout (guarded by custom header + Origin check). WebSockets connect directly to the API with the bearer token.

## ADR-006 Everything is a Document (page / whiteboard / board)
* **Decision**: whiteboards and kanban boards are `Document` rows with a `type`.
* **Why**: one permission model, sidebar tree, trash, search, comments and sharing for all content types.
* **Consequences**: whiteboards reuse the Yjs pipeline (Y.Map of shapes); boards use relational tables (`BoardColumn`, `BoardCard`) because card ordering/assignment are relational and queryable.

## ADR-007 shadcn/ui-style components written in-repo
* **Decision**: hand-write the shadcn/ui primitives we need (Button, Input, Dialog, DropdownMenu, …) on top of the `radix-ui` package, following shadcn's source conventions (cva + tailwind-merge).
* **Why**: shadcn is copy-in source by design; the CLI is interactive/network-bound and offers nothing beyond the files themselves.

## ADR-008 Redis optional in development
* **Decision**: when `REDIS_URL` is unset the API uses the in-memory Socket.IO adapter, in-memory presence and in-memory rate limiting.
* **Why**: zero-dependency local runs and simpler unit tests; production config requires Redis for >1 instance (documented, and the multi-instance test runs against real Redis).

## ADR-009 Kanban real-time via invalidation events
* **Decision**: board mutations go through REST (validated, transactional); the server then emits `board:changed` to `doc:<id>`; clients invalidate the TanStack Query cache. Drag & drop uses optimistic updates.
* **Alternatives**: Yjs for boards (loses relational querying/assignees), full event-sourced diffs.
* **Consequences**: an extra GET after each remote change — acceptable at board sizes.

## ADR-010 Fractional positions for ordering
* **Decision**: `position Float` for documents, columns and cards; new position = midpoint of neighbours; renormalise when gaps get tiny.
* **Why**: reorder touches one row, no cascade updates.

## ADR-011 Comments anchored by quoted text
* **Decision**: comments store the selected `anchorText` (and are listed in a side panel) rather than inline marks in the Yjs document.
* **Why**: inline comment marks inside the CRDT make restore/versioning and permission (commenters cannot edit the doc) significantly harder. Documented as a limitation.

## ADR-012 Every instance holding a doc persists every update (including Redis fan-out)
* **Context**: originally only the instance that received an update from its client persisted it. The multi-instance crash test (`apps/api/test/distributed.test.ts`) showed that if that instance is killed before its 400 ms flush, the update survived only in the memory of the *other* instances — and a freshly started instance loading from Postgres diverged.
* **Decision**: updates arriving over the `yjs:update` Redis channel are also appended to `YUpdate` by every instance holding the doc.
* **Alternatives**: periodic state-vector reconciliation against the DB (expensive, still leaves a window); synchronous write before broadcast (adds DB latency to every keystroke).
* **Consequences**: N× write amplification where N = number of instances that have the doc open (typically 1–2). Duplicate rows are harmless (Yjs updates are idempotent) and are folded by compaction.

## ADR-013 Rate limiting fails open when Redis is unavailable
* **Context**: `express-rate-limit` rejects requests with a 500 when its store errors, which would turn a Redis outage into a full API outage.
* **Decision**: `passOnStoreError: true` — requests proceed without limiting while Redis is down.
* **Consequences**: brute-force protection is temporarily weaker during a Redis outage (argon2's cost still slows password guessing); availability of the core product is preserved. `/ready` reports Redis as unhealthy so operators are alerted.
