# SyncSpace — portfolio & interview notes

## Resume description

**SyncSpace — real-time collaborative workspace (Notion/Miro/Trello-style)** · TypeScript, Next.js 16,
React 19, Node.js/Express, Socket.IO, Yjs (CRDT), PostgreSQL/Prisma, Redis, Docker, Playwright

- Built a full-stack collaborative editor where many users edit rich-text pages, whiteboards and
  Kanban boards simultaneously, with live cursors, presence, threaded comments with @mentions,
  notifications and version history.
- Designed a custom Yjs synchronization provider over Socket.IO (y-protocols sync + awareness) with
  per-message server-side authorization, offline edits (IndexedDB) and automatic reconciliation on
  reconnect.
- Made the real-time layer horizontally scalable: Redis-coordinated broadcasting across API
  instances and a PostgreSQL append-only CRDT update log with lock-guarded compaction; verified with a
  two-process test that hard-kills an instance mid-edit without data loss.
- Load-tested at 60 concurrent editors / 280 edits·s⁻¹ with p95 propagation latency of 54 ms and
  zero divergence; batched persistence cut database writes ~48×.
- Implemented security end to end: argon2id, rotating refresh tokens with reuse detection, CSRF
  defence, RBAC with workspace isolation, magic-byte upload validation, CSP/security headers, audit
  logging, rate limiting; 47 automated tests + Playwright multi-user E2E in GitHub Actions CI.

## 60-second pitch
"SyncSpace is a collaborative workspace like Notion plus Miro. The interesting part is the real-time
engine: documents are Yjs CRDTs, so concurrent edits merge without conflicts. I wrote the sync
provider myself over Socket.IO so a single authenticated socket carries everything and the server
can reject writes from read-only users per message. Every update is appended to a Postgres log and
compacted into snapshots; Redis fans updates out between API instances. I tested it the hard way —
two real server processes, kill one with SIGKILL mid-edit, and assert a fresh instance still
loads every keystroke — and that test actually found a durability bug that I then fixed."

## Technical interview topics (with where to look)

1. **CRDTs vs OT** — why Yjs: commutative, idempotent updates, no central transform server;
   state vectors; tombstones and GC. → `apps/api/src/realtime/yjs/manager.ts`
2. **Sync protocol** — SyncStep1 (state vector) → SyncStep2 (diff) in both directions, then
   incremental updates; why the server also sends SyncStep1 (recover offline edits).
   → `packages/collab-client/src/index.ts`
3. **Authorization in a CRDT system** — peeking the message type to allow SyncStep1 but drop
   Update/SyncStep2 from viewers; periodic role re-checks; forced room eviction across instances.
   → `CollabManager.handleSync`, `realtime/socket.ts`
4. **Durability** — append-only log + batched flush (400 ms), compaction under
   `pg_try_advisory_xact_lock`, why compaction reads DB rows not memory, and ADR-012 (fan-out
   persistence after the crash test failed).
5. **Horizontal scaling** — Socket.IO Redis adapter vs. a separate Yjs pub/sub channel, why no
   sticky sessions with websocket-only transport, Redis as coordination not storage.
6. **Presence** — per-connection entries with heartbeats and TTL, collapsing multiple tabs per
   user, handling crashed instances via expiry.
7. **Auth** — access token in memory + httpOnly refresh cookie, rotation with family-based reuse
   detection and a grace window for concurrent tabs, Web Locks to serialise refresh across tabs,
   same-origin rewrites to keep cookies first-party, CSRF reasoning.
8. **Multi-tenant isolation** — 404-not-403 for foreign IDs, computing effective document roles,
   guests via explicit shares. → `modules/documents/access.ts`
9. **Version history without rewriting history** — restore = forward CRDT change built from clones
   of the old fragment, plus PRE_RESTORE/RESTORE records.
10. **Ordering** — fractional indexing for drag-and-drop (one row update), rebalancing.
11. **Upload security** — MIME allowlist + magic bytes, no SVG/HTML, sandboxed CSP on downloads,
    random storage keys, authorized streaming instead of public URLs.
12. **Failure modes** — Redis outage (fail-open rate limits, 800 ms command timeout), Postgres
    outage (in-memory buffer with retry), instance crash (client resync heals).
13. **Testing strategy** — integration tests against real Postgres, protocol tests with real
    providers, multi-process distributed test, Playwright with isolated browser contexts per user,
    load test measuring propagation percentiles.
14. **Bugs found during verification** — refresh-reuse false positive, premature AUTO versions,
    durability gap, Zustand selector render loop, whiteboard focus race, build-time Next rewrites
    in Docker, Prisma config requiring a DB for codegen, rate limiter failing closed.

## Demo script (5 minutes)
1. `pnpm db:up && pnpm db:seed && pnpm dev`.
2. Sign in as Ada in Chrome and Grace in a private window; open *Getting started* in both.
3. Type in both — show live carets with names and the presence avatars.
4. Select text → Comment → mention @Ada → Ada's notification badge and toast.
5. History → save a version → delete everything → restore → it reappears for both.
6. Whiteboard: draw and add a sticky note — appears live, with live pointer.
7. Team board: drag a card between columns in one window, watch it move in the other.
8. Kill the network (DevTools offline) in one window, edit, go back online — edits merge.
9. Show `/metrics`, the distributed test, and the CI workflow.
