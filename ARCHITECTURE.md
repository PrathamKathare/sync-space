# SyncSpace Architecture

> Status: reflects the implemented system (all phases complete, 2026-11-24). See `DECISIONS.md` for rationale.

## 1. System overview

```
┌────────────────────────┐         HTTPS (same-origin /api/* rewrite)          ┌──────────────────────────────┐
│  Next.js 16 (apps/web) │ ───────────────────────────────────────────────────▶ │  Express 5 API (apps/api)    │
│  React 19, Tiptap 3,   │                                                      │  REST + Socket.IO 4.8        │
│  Yjs, TanStack Query,  │ ◀════════════ Socket.IO (WebSocket, JWT auth) ═════▶ │  Yjs sync server, presence   │
│  Zustand, Tailwind 4   │                                                      │  Zod validation, pino logs   │
└────────────────────────┘                                                      └──────┬───────────────┬───────┘
                                                                                       │               │
                                                                       Prisma 7 (pg)   │               │ ioredis
                                                                                       ▼               ▼
                                                                         ┌──────────────────┐  ┌───────────────────────┐
                                                                         │ PostgreSQL 16    │  │ Redis 7               │
                                                                         │ durable truth    │  │ Socket.IO adapter,    │
                                                                         │ (incl. Yjs log)  │  │ Yjs fan-out, presence │
                                                                         └──────────────────┘  │ rate-limit counters   │
                                                                                               └───────────────────────┘
                                                              Object storage: local disk (dev) or S3-compatible (prod)
```

Modular monolith. One API process type that can be scaled horizontally; all cross-instance
coordination goes through Redis; all durable state goes to PostgreSQL (or object storage for blobs).

### Monorepo layout

```
apps/api        Express + Socket.IO server (TypeScript, ESM, nodenext)
  src/config        env parsing (zod)
  src/lib           prisma, redis, logger, errors, jwt, storage, mailer, metrics
  src/middleware    auth, validation, rate limiting, error handler, request id
  src/modules/*     feature modules: auth, users, workspaces, invitations, documents,
                    versions, comments, notifications, boards, files, activity, search, health
  src/realtime      socket server, auth middleware, yjs sync (doc manager + persistence),
                    presence, rooms, emitters
  prisma/           schema.prisma, migrations, seed.ts
  test/             vitest integration + socket tests
apps/web        Next.js App Router frontend
  src/app           routes
  src/components    ui (shadcn-style primitives), layout, editor, whiteboard, kanban, ...
  src/lib           api client, auth store, socket singleton, yjs provider, query hooks
packages/shared Zod schemas, enums, socket event contracts shared by api + web
e2e/            Playwright end-to-end tests
infra/          Dockerfiles, compose, deployment manifests
```

## 2. Data model (PostgreSQL via Prisma)

| Model | Purpose | Key constraints / indexes |
|---|---|---|
| `User` | account, profile, cursor color | `email` unique (lower-cased), `googleId` unique |
| `RefreshToken` | hashed refresh tokens, rotation families | `tokenHash` unique, index `(userId)`, `(familyId)` |
| `Workspace` | tenant boundary | — |
| `WorkspaceMember` | membership + role (`OWNER/ADMIN/MEMBER/GUEST`) | unique `(workspaceId,userId)` |
| `Invitation` | email invites with hashed token, role, expiry | `tokenHash` unique, index `(workspaceId)` |
| `Document` | tree node of type `PAGE / WHITEBOARD / BOARD`; title, icon, visibility, soft delete, `searchText` | index `(workspaceId,parentId,position)`, GIN full-text index on title+searchText |
| `DocumentPermission` | per-user explicit doc role (`EDITOR/COMMENTER/VIEWER`) | unique `(documentId,userId)` |
| `YUpdate` | append-only Yjs update log (binary) | `id` bigserial, index `(documentId,id)` |
| `YSnapshot` | compacted Yjs state per doc + `lastUpdateId` watermark | PK `documentId` |
| `DocumentVersion` | immutable version snapshots (Yjs state) with number, reason, author | unique `(documentId,number)` |
| `Comment` | threaded comments (`parentId`), anchor text, resolve, mentions | index `(documentId,createdAt)` |
| `Notification` | per-user inbox with read state | index `(userId,readAt,createdAt)` |
| `BoardColumn` / `BoardCard` | Kanban for `BOARD` docs, fractional `position` | index `(documentId,position)`, `(columnId,position)` |
| `Attachment` | uploaded file metadata, storage key | index `(workspaceId)`, `(documentId)` |
| `Activity` | workspace activity feed | index `(workspaceId,createdAt)` |
| `AuditLog` | security-relevant events (login, token reuse, role changes, deletes) | index `(userId,createdAt)` |

Everything that matters is a `Document` (page, whiteboard, kanban board): one permission model, one
sidebar tree, one trash, one search index, comments on everything.

## 3. Authorization model

Workspace role ladder: `OWNER > ADMIN > MEMBER > GUEST`.

Effective document role (`EDITOR > COMMENTER > VIEWER > none`), computed server side in
`modules/documents/access.ts` on **every** request / socket join:

1. Requester must be a member of the document's workspace (workspace isolation) — otherwise 404 (never 403, to avoid leaking existence).
2. `OWNER`/`ADMIN` → `EDITOR`.
3. Explicit `DocumentPermission` → that role (combined with rule 4 by max).
4. `MEMBER` → `EDITOR` if `visibility = WORKSPACE`, or if they created a `PRIVATE` doc.
5. `GUEST` → only explicit permissions.
6. Soft-deleted documents are only visible in Trash to editors.

Sharing a doc with an email that is not a workspace member adds that user as `GUEST` (so a guest can
see exactly the shared documents and nothing else).

| Capability | Required |
|---|---|
| Read doc, versions, comments | VIEWER |
| Comment / reply / resolve own | COMMENTER |
| Edit content, title, create versions, restore, upload attachment to doc, kanban changes | EDITOR |
| Change sharing/visibility, move, delete | EDITOR (+ MEMBER role in workspace) |
| Manage members/invitations/settings | ADMIN |
| Delete workspace, transfer ownership | OWNER |

## 4. Authentication

* Passwords hashed with **argon2id**.
* **Access token**: JWT (HS256, 15 min, claims `sub`, `sid` (session family)), returned in JSON and kept **in memory** on the client; sent as `Authorization: Bearer`. Also mirrored into an `httpOnly` cookie scoped to `/api/files` so `<img src>` attachments work.
* **Refresh token**: 256-bit random, stored as SHA-256 hash, `httpOnly; Secure; SameSite=Lax; Path=/api/auth` cookie, 30 days.
  * **Rotation**: every `/auth/refresh` revokes the presented token and issues a new one in the same `familyId`.
  * **Reuse detection**: presenting an already-rotated token revokes the entire family (all sessions derived from that login) and writes an `AuditLog` entry.
* **CSRF**: the only cookie-authenticated, state-changing endpoints are `/auth/refresh` and `/auth/logout`; they require the `X-SyncSpace-CSRF: 1` header (forces CORS preflight for cross-origin callers) and an allowed `Origin`. All other endpoints use bearer tokens (not ambient), so CSRF does not apply.
* **Google OAuth** (authorization code + PKCE + `state` cookie) when `GOOGLE_CLIENT_ID/SECRET` are set; links by verified email.
* `ss_session=1` non-sensitive cookie on `/` lets Next.js middleware redirect unauthenticated users quickly; the real check is always the API.

## 5. REST API (prefix `/api`)

All bodies validated with Zod (`packages/shared`). Errors: `{ error: { code, message, details? } }`.

* **Auth**: `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `PATCH /auth/me`, `POST /auth/change-password`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `GET /auth/google`, `GET /auth/google/callback`, `GET /auth/providers`
* **Workspaces**: `GET|POST /workspaces`, `GET|PATCH|DELETE /workspaces/:wid`, `GET /workspaces/:wid/members`, `PATCH|DELETE /workspaces/:wid/members/:uid`, `POST /workspaces/:wid/leave`
* **Invitations**: `GET|POST /workspaces/:wid/invitations`, `DELETE /workspaces/:wid/invitations/:id`, `GET /invitations/:token`, `POST /invitations/:token/accept`
* **Documents**: `GET|POST /workspaces/:wid/documents` (`?trash=1`), `GET|PATCH|DELETE /documents/:id`, `POST /documents/:id/move`, `POST /documents/:id/restore`, `DELETE /documents/:id/permanent`, `GET|POST /documents/:id/permissions`, `DELETE /documents/:id/permissions/:uid`, `GET /workspaces/:wid/search?q=`
* **Versions**: `GET|POST /documents/:id/versions`, `GET /documents/:id/versions/:vid`, `POST /documents/:id/versions/:vid/restore`
* **Comments**: `GET|POST /documents/:id/comments`, `PATCH|DELETE /comments/:id`, `POST /comments/:id/resolve`, `POST /comments/:id/reopen`
* **Notifications**: `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all`
* **Boards**: `GET /documents/:id/board`, `POST /documents/:id/board/columns`, `PATCH|DELETE /board/columns/:id`, `POST /documents/:id/board/cards`, `PATCH|DELETE /board/cards/:id`
* **Files**: `POST /workspaces/:wid/files` (multipart, `documentId?`), `GET /workspaces/:wid/files`, `GET /files/:id/content`, `DELETE /files/:id`
* **Activity**: `GET /workspaces/:wid/activity`
* **Ops**: `GET /health` (liveness), `GET /ready` (db + redis), `GET /metrics` (Prometheus, optional bearer token)

## 6. Real-time (Socket.IO)

Single namespace `/`, one multiplexed socket per browser tab. Handshake `auth: { token }`
(access JWT, verified in `io.use`). `connect_error` with `unauthorized` → client refreshes and reconnects.

### Rooms
| Room | Members | Used for |
|---|---|---|
| `user:<userId>` | all sockets of a user (all tabs, all instances) | notifications, access revocation |
| `ws:<workspaceId>` | sockets viewing a workspace | tree changes, workspace presence, activity |
| `doc:<docId>` | sockets with the doc open | Yjs sync, awareness, comments, board events, doc presence |

Joining `ws:`/`doc:` rooms is **authorized server side** (membership / effective role) and acked.

### Event contracts (see `packages/shared/src/socket.ts`)
Client → server (all acked `{ ok, error? }`):
* `workspace:join {workspaceId}` / `workspace:leave`
* `doc:join {docId}` → `{ ok, role }` / `doc:leave {docId}`
* `yjs:sync {docId, payload: Uint8Array}` — y-protocols sync message (step1/step2/update)
* `yjs:awareness {docId, payload: Uint8Array}` — y-protocols awareness update
* `presence:heartbeat`

Server → client:
* `yjs:sync`, `yjs:awareness`, `yjs:awareness-query {docId}`
* `presence:doc {docId, users[]}`, `presence:workspace {workspaceId, users[]}`
* `notification:new`, `comment:changed`, `board:changed`, `tree:changed`, `document:changed`, `doc:access-changed`, `version:restored`

**Durable vs ephemeral**: Yjs updates, comments, board edits, notifications are persisted to Postgres
*before/while* being broadcast. Awareness (cursors/selections) and presence are ephemeral (memory/Redis with TTL).

## 7. Yjs synchronization protocol

Implemented deliberately on top of Socket.IO using `y-protocols/sync` + `y-protocols/awareness`
binary messages (`apps/api/src/realtime/yjs/*`, `apps/web/src/lib/collab/socket-provider.ts`).

1. Client emits `doc:join`; server authorizes, loads doc (`YSnapshot` + `YUpdate` rows after watermark) into an in-memory `Y.Doc` (per instance, ref-counted).
2. Client sends **SyncStep1** (its state vector). Server replies **SyncStep2** (missing updates) and sends its own SyncStep1 so the client returns anything the server lacks (offline edits).
3. Afterwards each local change produces an **Update** message. Server: authorizes write (`EDITOR` only — viewers/commenters may send SyncStep1 only), applies to its doc, broadcasts to `doc:<id>` (via Redis adapter → all instances), publishes the raw update on Redis channel `syncspace:yjs:update` so other instances' in-memory docs stay current, and enqueues persistence. Instances that receive an update through that channel **also** persist it (ADR-012) so a crash of the receiving instance before its flush cannot lose data.
4. **Persistence**: updates are buffered per doc and flushed every 400 ms as one merged `YUpdate` row. **Compaction** (> 100 rows, or when the last client leaves) runs in a transaction guarded by `pg_try_advisory_xact_lock`: snapshot + rows → `Y.encodeStateAsUpdate` → upsert `YSnapshot`, delete compacted rows. Derived data (plain-text `searchText` for search) is refreshed then too; an `AUTO` version is recorded if the last version is older than 10 min and content changed.
5. **Recovery**: CRDT updates are idempotent and commutative, so duplicate delivery is harmless. On reconnect the provider re-joins and redoes step 1/2 in both directions, which heals any gap (client or server). Server restart: docs reload from Postgres. A crash can lose at most the 400 ms buffer server-side, and those updates are re-sent by clients on their next sync. Client-side `y-indexeddb` keeps an offline copy so a reload while offline does not lose edits.
6. **Awareness**: relayed to the room; each instance keeps a server-side `Awareness` for its local sockets so it can broadcast removal of a socket's client IDs on disconnect. On join the server emits `yjs:awareness-query` so existing peers (possibly on other instances) re-announce their state.

## 8. Version history

`DocumentVersion` rows store full Yjs state (`encodeStateAsUpdate`) — immutable. Restore = load the
old state into a temporary doc and, inside a transaction on the **live** doc, replace the fragment
content with clones of the old content. That produces a normal Yjs update (synced to everyone,
persisted to the log) and two new version rows (`PRE_RESTORE` of current state and `RESTORE`
pointing at `restoredFromId`). No history is ever deleted.

## 9. Redis architecture

| Use | Mechanism | Failure behaviour |
|---|---|---|
| Socket.IO cross-instance broadcast | `@socket.io/redis-adapter` (pub/sub) | if `REDIS_URL` unset → in-memory adapter (single instance) |
| Yjs doc fan-out between instances | channel `syncspace:yjs:update` (`{i: instanceId, d: docId, u: base64 update}`) | clients heal via sync on reconnect |
| Presence | hash `presence:doc:<id>` / `presence:ws:<id>` field = socketId, JSON with `ts`; entries older than 45 s are expired on read; heartbeats every 15 s | stale entries expire automatically |
| Rate limiting | `rate-limit-redis` store (`rl:<scope>:<key>`) | memory store without Redis; **fails open** during an outage (ADR-013), commands time out after 800 ms |

Redis Pub/Sub is **never** used as durable storage.

## 10. Files / uploads

Multer memory storage with a size cap (`UPLOAD_MAX_BYTES`, default 10 MB), MIME allowlist **and**
magic-byte sniffing (declared type must match content), random storage keys, original name kept only
as metadata, downloads served with `Content-Disposition` + `X-Content-Type-Options: nosniff` through an
authorized endpoint (never public bucket URLs). SVG/HTML are not allowed (XSS). Drivers: local disk
(`STORAGE_DRIVER=local`) and S3-compatible (`STORAGE_DRIVER=s3`, works with AWS S3, Supabase Storage S3 endpoint, R2, MinIO).

## 11. Error handling & observability

* `AppError(status, code, message)`; Zod errors → 400 `VALIDATION_ERROR`; Prisma unique violation → 409; unknown → 500 with generic message (details only in logs).
* `pino` JSON logs with request id (`x-request-id`), user id; secrets redacted.
* `/metrics` via `prom-client`: HTTP latency histogram, socket connections, docs loaded, Yjs updates/sec, persistence flush timings.
* Optional Sentry (`SENTRY_DSN`).

## 12. Deployment architecture

* **Web** → Vercel (or Docker). `API_INTERNAL_URL` is used by Next.js rewrites so the browser talks to the same origin for REST; `NEXT_PUBLIC_SOCKET_URL` points directly at the API for WebSockets.
* **API** → Railway / Fly / VPS via `apps/api/Dockerfile`; run ≥ 2 replicas behind a load balancer with WebSocket support (sticky sessions not required when clients use `transports: ['websocket']`).
* **PostgreSQL** → managed (Railway, Neon, Supabase, RDS). `prisma migrate deploy` on release.
* **Redis** → managed (Upstash, Railway, ElastiCache).
* **CI** → GitHub Actions: lint, typecheck, unit/integration tests with Postgres + Redis services, build, Playwright E2E.

## 13. Performance (measured 2026-11-24, single dev instance on a laptop, Redis adapter enabled)

| Scenario | Result |
|---|---|
| 60 clients, 3 docs, 5 edits/s each (280 edits/s, 79,800 deliveries) | p50 28 ms · p95 54 ms · p99 68 ms propagation; 0 lost deliveries; 0 diverged replicas |
| 200 clients, 4 docs (load generator saturated at 413 edits/s, 303,800 deliveries) | 0 lost; 0 diverged; p50 567 ms — latency dominated by the single-process generator decoding ~20k updates/s |
| Persistence batching | 10,400 client updates → 217 `YUpdate` inserts (~48:1) |

Scaling levers: more API replicas (Redis adapter), Postgres connection pool (`max: 20` per
instance), `YJS_FLUSH_INTERVAL_MS`, `YJS_COMPACT_THRESHOLD`. Hot documents are bounded by one
Node event loop per instance holding them; extreme fan-out would warrant sharding documents to
instances (consistent hashing) — not needed at current scale.

## 14. Testing architecture

* **Unit** — shared schemas/roles/ordering, web utilities.
* **Integration** — Express app + real Postgres via Supertest (`apps/api/test/*.test.ts`), DB truncated between tests.
* **Protocol** — real `SocketIOProvider` clients against an in-process server: convergence, viewer write rejection, offline/reconnect, restart persistence, awareness, presence, restore, live revocation.
* **Distributed** — two spawned API processes sharing Postgres + Redis, including SIGKILL of one instance mid-edit.
* **E2E** — Playwright, one isolated browser context per user.
* **Load** — `apps/api/scripts/load-test.ts`.
