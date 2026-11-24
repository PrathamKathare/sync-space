# SyncSpace — Interview Preparation

Everything below matches the actual code. If an interviewer asks about something the project
does **not** do, say so honestly and explain how you would add it — that is a strong answer.

---

## 1. Two-minute project introduction (say this out loud)

> "SyncSpace is a real-time collaborative workspace — think Notion and Google Docs combined with
> a whiteboard and Kanban boards. Teams create workspaces, invite people with roles, and work on
> pages, whiteboards and boards together. When two people type in the same page, each sees the
> other's text and named cursor instantly, and nothing gets overwritten.
>
> The frontend is Next.js with React, Tiptap for the rich-text editor, and TanStack Query for data.
> The backend is a Node.js modular monolith using Express for REST and Socket.IO for live
> connections, with PostgreSQL through Prisma as the database and Redis for coordination.
>
> The core problem was merging simultaneous edits. I used Yjs, which is a CRDT — a data structure
> where every copy ends up identical no matter what order edits arrive in. I wrote my own Yjs
> provider over Socket.IO instead of using an off-the-shelf server, so one authenticated
> connection carries everything and the server can check permissions on every message — for
> example, viewers can read but their edits are dropped.
>
> Every edit is saved to an append-only log in PostgreSQL, batched every 400 milliseconds, and
> compacted into snapshots. Redis lets several server copies share live updates, so it can scale
> horizontally. Around that I built comments with mentions, notifications, version history where
> restoring never deletes history, file uploads with content checking, and secure authentication
> with rotating refresh tokens.
>
> I tested it with 47 automated tests, including a test that runs two real server processes and
> kills one in the middle of editing — that test actually found a data-loss bug that I fixed — plus
> Playwright tests with two users in two browsers, and a load test where 60 clients got
> 54-millisecond 95th-percentile latency with zero divergence."

**Short (30-second) version:** "A Notion-style collaborative workspace. Next.js frontend, Express
and Socket.IO backend, PostgreSQL and Redis. Real-time editing uses the Yjs CRDT with a custom
Socket.IO provider that enforces permissions per message. Edits are persisted in a Postgres log
and shared across server instances through Redis. Fully tested including multi-instance crash
recovery and multi-user browser tests."

---

## 2. Explaining the architecture (whiteboard version)

Draw this:

```
 Browser A          Browser B
 (Next.js, Tiptap,  (same)
  Yjs doc copy)
   │  REST /api     │  Socket.IO (WebSocket)
   ▼                ▼
 ┌────────────┐   ┌────────────┐      ← 1 or more API instances
 │ API #1     │   │ API #2     │        (Express + Socket.IO + Yjs copy of open docs)
 └─────┬──────┘   └──────┬─────┘
       │  Redis: adapter + "yjs:update" channel + presence
       └──────────┬──────┘
                  ▼
             PostgreSQL  (users, workspaces, documents, permissions, comments,
                          versions, notifications, boards, files + Yjs update log)
```

Talking points, in order:
1. **Two channels.** REST for normal data (workspaces, comments, boards). One Socket.IO
   connection per tab for live data (document edits, cursors, presence, notifications).
2. **Same-origin REST.** The browser calls `/api` on the website's own address; Next.js forwards
   it to the API. This keeps cookies first-party and simple.
3. **Rooms.** Every socket joins `user:<id>`; viewing a workspace joins `ws:<id>`; opening a
   document joins `doc:<id>`. Joining is authorized on the server.
4. **Collaboration engine.** Each API instance keeps an in-memory Yjs copy of each open document
   (`SharedDoc`). Edits are applied, broadcast to the room, published on Redis for other instances,
   and saved to Postgres in batches.
5. **Storage.** Postgres is the source of truth. Redis only coordinates — losing Redis loses no data.
6. **Everything is a Document.** Pages, whiteboards and boards share one table, so permissions,
   tree, trash, search and comments work the same for all.
7. **Security everywhere on the server** — the frontend never decides permissions.

---

## 3. Thirty technical questions with answers

### Real-time and collaboration

**1. What is a CRDT and why did you use Yjs?**
A CRDT (Conflict-free Replicated Data Type) is a data structure that many copies can edit
independently, and when the edits are exchanged, all copies end up in the same state regardless of
order or duplicates. I used Yjs because it is a mature CRDT with Tiptap/ProseMirror bindings
(`@tiptap/extension-collaboration`), an awareness protocol for cursors, and efficient binary
updates. It means I don't need a central server to resolve conflicts.

**2. How is that different from Operational Transformation (OT), which Google Docs used?**
OT transforms each operation against concurrent operations and usually needs a central server to
decide the order. CRDTs give each character a unique identity so merges are commutative —
order doesn't matter. That makes offline editing and multiple server instances much easier,
at the cost of some extra metadata in memory.

**3. Why not use an existing server like y-websocket or Hocuspocus?**
I already needed Socket.IO for notifications and presence, and its Redis adapter for scaling.
Writing the provider (`packages/collab-client/src/index.ts`) on top of Socket.IO meant one
authenticated connection for everything and full control of authorization per message — I can
look at the message type and drop write messages from viewers (`CollabManager.handleSync`).

**4. Walk me through the sync protocol.**
After `doc:join` succeeds, the client sends **SyncStep1** — its state vector, a compact summary of
what it has. The server replies with **SyncStep2** — only the missing updates. The server also
sends its own SyncStep1 (in `greet()`), so the client replies with what the server is missing.
After that, each local change is sent as an **Update** message. The two-way handshake is what
makes reconnection and offline edits work.

**5. How do you stop a viewer from editing by modifying the frontend?**
The server never trusts the client. On `doc:join` the server computes the role and stores it on the
socket. In `handleSync` it reads the first number of the message (the message type); if it is not
SyncStep1 and the role is not EDITOR, the message is dropped and the
`syncspace_yjs_rejected_total` metric goes up. A test (`collab.test.ts` "rejects writes from
viewers") proves the server document stays unchanged.

**6. What happens if a user's access is removed while they have the document open?**
When a share is removed, the server calls `removeUserFromRoom()`, which uses Socket.IO's
`socketsLeave` — this works across all instances through Redis. It also emits
`doc:access-changed`; the client re-joins, the join is refused, and the status becomes "denied".
The offline IndexedDB copy is cleared. As a backup, each socket's role is re-checked in the
background every 60 seconds.

**7. How do live cursors work?**
Yjs has an "awareness" protocol for temporary state: name, colour, cursor position. The client
puts its user info in awareness; Tiptap's `CollaborationCaret` extension reads others' states and
draws carets. The server relays awareness to the room and remembers which awareness ids belong to
which socket, so when that socket disconnects it broadcasts their removal. Awareness is never
saved to the database.

**8. How does presence handle multiple tabs and crashed servers?**
Each connection writes an entry with a timestamp into a Redis hash (`presence:doc:<id>`). Browsers
send a heartbeat every 15 seconds. `listPresence()` ignores entries older than 45 seconds and
groups entries by user, counting connections — so two tabs show as one person with "2 tabs". If a
server crashes, its entries simply expire.

**9. How do offline edits work?**
Each open document is also stored in IndexedDB (`y-indexeddb`), so a page reload while offline
keeps the edits. Edits made while disconnected stay in the local Yjs document; on reconnect the
provider re-joins and the SyncStep1/SyncStep2 exchange sends them to the server. Tested in
"recovers offline edits after reconnection".

### Persistence and data

**10. How are documents stored?**
Not as HTML or JSON. Yjs updates (binary) are appended to the `YUpdate` table. When a document has
100 new rows, or when the last person leaves, `compact()` merges the snapshot and rows into one
`YSnapshot` and deletes the old rows. Loading = snapshot + newer rows. A plain-text copy is stored
in `Document.searchText` for search.

**11. Why batch writes every 400 ms?**
Typing produces an update per keystroke. Writing each one would hammer the database. `enqueue()`
buffers updates and `flush()` writes them as one merged row. In a test run, 10,400 client updates
became 217 database writes — about 48 to 1. The trade-off: a server crash can lose up to 400 ms of
updates server-side, but clients resend them on the next sync, and other instances also save
them (question 13).

**12. How do you make compaction safe when several servers run?**
Compaction runs inside a database transaction that first takes
`pg_try_advisory_xact_lock(hashtext(documentId))`. If another server holds the lock, this one
skips. Compaction also reads from database rows, not from any server's memory, so it is always
based on what is actually saved.

**13. Tell me about a bug your tests found.**
Originally only the server that received an edit from the browser saved it. My distributed test
kills that server with SIGKILL right after an edit. The other server had the edit in memory (via
Redis) but never saved it, so a freshly started server loaded an older document. The fix: servers
also persist updates that arrive through Redis. Duplicates are harmless because Yjs updates are
idempotent, and compaction removes them. This is recorded as ADR-012 in `DECISIONS.md`.

**14. How does version restore work without losing history?**
Versions are immutable rows storing the full Yjs state. To restore, the server saves a
`PRE_RESTORE` version, loads the old state into a temporary Yjs document, and replaces the live
document's content with clones of the old content inside one transaction (`replaceContent()`).
That is a normal forward edit — it syncs live to everyone and is saved like any other edit. Then it
saves a `RESTORE` version that points to the source version.

**15. Why are pages, whiteboards and boards all "Documents"?**
So that one permission system, one sidebar tree, one trash, one search and one comments system
work for all three. Pages and whiteboards store content in Yjs; boards use relational tables
(`BoardColumn`, `BoardCard`) because cards need assignees, due dates and ordering that are easier
to query in SQL.

**16. How do you order items for drag and drop?**
Fractional positions (`packages/shared/src/position.ts`). A new position is the midpoint between
the neighbours, so moving an item updates only one row. When the gap gets too small,
`needsRebalance` is set and the list is renumbered.

**17. How does search work?**
PostgreSQL full-text search with a GIN index on `title + searchText` (created in the
`search_index` migration), plus `ILIKE` for partial title matches. The query uses parameters (safe
from SQL injection) and escapes `%` and `_`. Results are filtered with the same permission function
so users never see documents they can't open.

### Security and auth

**18. Explain your authentication design.**
Passwords are hashed with argon2id. Login returns a 15-minute JWT access token, kept only in
JavaScript memory (not localStorage, so an XSS attack can't simply read it from storage), and a
random refresh token in an `httpOnly`, `SameSite=Lax` cookie limited to `/api/auth`. Only the
SHA-256 hash of the refresh token is stored in the database.

**19. What is refresh-token rotation and reuse detection?**
Every refresh replaces the refresh token with a new one in the same "family". If an old token that
was already replaced is used again, someone probably stole it — so the server revokes the whole
family and writes an `auth.refresh_reuse_detected` audit entry. A 20-second grace window handles
two tabs refreshing at the same time, and on the client a Web Lock (`navigator.locks`) makes tabs
take turns.

**20. How do you protect against CSRF?**
Most endpoints use a bearer token in a header, which a malicious site cannot attach, so CSRF
doesn't apply. The only cookie-based endpoints are `/auth/refresh` and `/auth/logout`; they require
a custom header `x-syncspace-csrf: 1` (a cross-site page cannot send it without a CORS preflight,
which the server rejects) and check that the `Origin` is allowed. Cookies are also `SameSite=Lax`.

**21. How do you make sure one workspace can't see another's data?**
Every query is scoped by membership. `requireMember` and `computeDocRole` return "no access" for
non-members, and the API answers **404, not 403**, so an attacker can't even learn that an id
exists. The test "isolates workspaces" tries 11 different endpoints as an outsider and expects 404
or 400 for each.

**22. How do you secure file uploads?**
A size limit (10 MB default), an allowlist of types (no SVG or HTML, which can run scripts), and a
magic-byte check: the first bytes of the file must match the claimed type. File names are
sanitized and storage keys are random UUIDs. Downloads go through an endpoint that checks
permissions and sends `nosniff` and a sandboxing Content-Security-Policy.

**23. What rate limiting do you have?**
HTTP limits with `express-rate-limit` stored in Redis so they work across instances: 20
login/register attempts per 15 minutes per IP, 600 API requests per minute, 30 uploads per minute,
30 invitations/shares per 10 minutes. On sockets, each connection may send 400 messages per second;
above that messages are dropped, and at 3× the connection is closed.

### Scaling, reliability and operations

**24. How does it scale horizontally?**
Run more API instances behind a load balancer. The Socket.IO Redis adapter makes `io.to(room).emit`
reach sockets on every instance. Yjs updates are also published on a Redis channel so each
instance's in-memory copy stays current. Presence and rate-limit counters live in Redis. Sticky
sessions are not needed because clients use only the WebSocket transport. This is verified with
two real processes in `distributed.test.ts`.

**25. What happens if Redis goes down?**
The REST API keeps working: rate limiting "fails open" (`passOnStoreError: true`) and Redis commands
time out after 800 ms. `/ready` reports Redis as down. Cross-instance live updates stop until Redis
returns; then the sync handshake on reconnect fixes any differences. I tested this by stopping the
Redis container under a running API. With a single instance you can run without Redis entirely.

**26. What happens if the API crashes?**
Clients reconnect automatically (to any instance) and redo the sync handshake, which re-sends
anything the server lacks. Updates were also saved by any other instance holding the document. On a
normal shutdown (SIGTERM/SIGINT), `closeAll()` flushes and compacts every open document first.

**27. How do you monitor it?**
`/health` for liveness, `/ready` for readiness (database + Redis), `/metrics` in Prometheus format
with custom metrics like socket connections, documents loaded, Yjs updates, flush duration and
rejected writes. Logs are JSON from pino with a request id and secrets redacted. Sentry is wired in
and turns on when `SENTRY_DSN` is set. Security events go to the `AuditLog` table.

**28. How did you test performance and what were the results?**
`apps/api/scripts/load-test.ts` connects many Yjs clients, each writing a timestamp; receivers
measure how long it took to arrive. With 60 clients on 3 documents at 280 edits per second:
p50 28 ms, p95 54 ms, p99 68 ms, all 79,800 deliveries received and zero diverged copies. At 200
clients the single-process load generator itself became the bottleneck — I report that honestly
rather than claiming a bigger number.

### Frontend and engineering process

**29. How does the frontend manage state?**
Three kinds: **server data** with TanStack Query (cached, refetched when socket events say it
changed); **small global state** with Zustand (logged-in user, presence lists); and
**collaborative document state** in Yjs, bound to Tiptap or the whiteboard. One bug I fixed: a
Zustand selector returned a new empty array every time, which caused an infinite re-render loop;
the fix was a shared constant `EMPTY` array.

**30. How is the project tested and kept consistent?**
Shared Zod schemas and TypeScript types in `packages/shared` keep frontend and backend contracts in
sync. Tests: unit tests, API integration tests against a real Postgres, real-time protocol tests
using the actual provider, a two-process distributed test, Playwright with one browser context per
user, and a load test. ESLint, Prettier and TypeScript checks run in GitHub Actions together with
builds, a dependency audit and Docker image builds.

---

## 4. Project-specific scenarios

Practise answering these as stories: **situation → what the code does → why**.

### Scenario 1 — "Two users type in the same spot at the same moment."
Each browser applies its own edit locally first (instant feedback), then sends a Yjs update. The
server applies both and broadcasts each to the other user. Because Yjs gives every inserted
character a unique id and a deterministic order, both browsers end up with the same text — for
example "AAABBB" or "BBBAAA", but identical on both. The test "converges concurrent edits from
multiple clients" does this with three clients.

### Scenario 2 — "A user loses Wi-Fi for 10 minutes while writing."
The status badge shows "Offline — edits are kept locally". Edits stay in the Yjs document and in
IndexedDB, even if they reload. Socket.IO reconnects automatically; the provider re-joins, and the
SyncStep1/SyncStep2 exchange uploads their edits and downloads everyone else's. CRDT merging means
nothing is overwritten.

### Scenario 3 — "Someone removes a teammate from the workspace while they're editing."
`removeMember()` deletes the membership and the teammate's document permissions in a transaction,
then forces their sockets out of the workspace room and every document room (across all
instances), and emits `workspace:changed` with `removed`. Their browser shows "You were removed
from this workspace" and navigates away. Any further edit message is ignored because the socket is
no longer in the room.

### Scenario 4 — "A refresh token is stolen."
If the attacker uses it first, the real user's next refresh presents an already-rotated token →
reuse detected → the whole session family is revoked, both are logged out, and an audit entry is
written. The stolen access token stays valid for at most 15 minutes. The user can also see and
revoke sessions on the account settings page, and changing the password signs out all other
sessions.

### Scenario 5 — "Your app suddenly gets 10× more users. What do you do?"
Add API instances (they coordinate through Redis; no code change). Watch `/metrics`: event-loop
lag, socket connections per instance, flush duration. Use a managed Postgres with a connection
pooler (each instance uses a pool of 20) and S3 storage for files. If one document becomes very hot,
the next step would be routing each document to one instance (consistent hashing) — that is not
built, and I'd say so.

### Scenario 6 — "A user uploads `invoice.pdf` that is actually an executable."
`multer` accepts the declared type `application/pdf`, but `contentMatchesType()` checks the first
bytes for `%PDF-`. They don't match, so the server returns 415 "File content does not match its
type" before anything is stored. Tested in `features.test.ts`.

### Scenario 7 — "Someone restores an old version while three people are editing."
The restore runs on the live server document through `collab.withDoc()`. The change is broadcast to
all three immediately, and saved. Anyone who preferred the newer text can restore the
`PRE_RESTORE` version, which was saved automatically. History is never deleted.

### Scenario 8 — "How would you add a new feature, e.g. card comments on Kanban?"
1. Add a Prisma model or reuse `Comment` with a `cardId`, then create a migration.
2. Add Zod schemas in `packages/shared/src/schemas.ts`.
3. Add routes in `modules/boards` that call `requireDocRole(..., 'COMMENTER')`.
4. Emit `board:changed` (or a new event added to `packages/shared/src/socket.ts`).
5. Add a TanStack Query hook in `apps/web/src/lib/queries.ts` and UI in `kanban-board.tsx`.
6. Write an integration test in `apps/api/test/features.test.ts`.

### Scenario 9 — "Tell me about a hard bug."
Pick one:
- **Durability gap** (question 13) — found by killing a server process in a test.
- **Whiteboard sticky notes losing text** — the browser's default mousedown behaviour moved focus
  away from the newly created textarea, so it immediately "saved" an empty note. Fixed by calling
  `preventDefault()` on pointerdown and opening the editor one tick later; verified in the browser.
- **Docker build of the web app** — Next.js `rewrites()` are computed at **build** time, so the
  API address had to become a build argument, not a runtime variable.

### Scenario 10 — "What would you improve?"
Be honest (from `TODO.md`):
- Comments are anchored by quoted text, not by CRDT positions, so heavily edited text may not be
  found again — I'd use Yjs relative positions.
- There is no password-reset email flow yet.
- Access tokens are stateless, so a revoked session's token works for up to 15 minutes.
- The whiteboard uses SVG; huge boards would need canvas rendering.
- The API Docker image is large (~0.9 GB) because the Prisma CLI is included for migrations.

---

## 5. Numbers and names to remember

| Fact | Value | Where |
|---|---|---|
| Access token lifetime | 15 minutes (900 s) | `ACCESS_TOKEN_TTL_SECONDS` in `config/env.ts` |
| Refresh token lifetime | 30 days | `REFRESH_TOKEN_TTL_DAYS` |
| Refresh grace window | 20 seconds | `ROTATION_GRACE_MS` in `auth.service.ts` |
| Yjs flush interval | 400 ms | `YJS_FLUSH_INTERVAL_MS` |
| Compaction threshold | 100 rows | `YJS_COMPACT_THRESHOLD` |
| Auto version interval | 10 minutes | `AUTO_VERSION_INTERVAL_MS` |
| Unload empty document after | 15 seconds | `UNLOAD_DELAY_MS` in `manager.ts` |
| Presence heartbeat / expiry | 15 s / 45 s | `packages/shared/src/socket.ts` |
| Socket role re-check | 60 seconds | `ROLE_RECHECK_MS` in `socket.ts` |
| Max upload size | 10 MB | `UPLOAD_MAX_BYTES` |
| Database models | 17 | `prisma/schema.prisma` |
| Automated tests | 47 (8 shared, 3 web, 36 API) + 3 E2E | `pnpm test`, `pnpm e2e` |
| Load test | 60 clients, p95 54 ms, 0 divergence | `scripts/load-test.ts` |
| Write batching | ~48 updates per database write | `/metrics` observation |

## 6. Key vocabulary
- **CRDT** — data structure that merges concurrent edits without conflicts.
- **State vector** — Yjs summary of which edits a copy already has.
- **Awareness** — temporary shared state (cursors, names), not saved.
- **Room** — a Socket.IO group of connections that receive the same events.
- **Redis adapter** — lets Socket.IO rooms span several server instances.
- **Idempotent** — applying the same thing twice has the same effect as once.
- **Compaction** — merging many small saved updates into one snapshot.
- **Advisory lock** — a PostgreSQL lock your code takes by name, used to stop two servers compacting at once.
- **Refresh-token rotation** — each refresh issues a new token and invalidates the old one.
- **Optimistic update** — update the UI first, roll back if the server rejects.
- **Fractional indexing** — ordering by numbers you can always insert between.
- **Modular monolith** — one deployable backend split into clear feature modules.
