# SyncSpace — Project Explanation

This document explains **what SyncSpace is, how it is built, and how the pieces work together**,
in simple English. Every feature described here exists in the code; file paths are given so you
can open them and look.

---

## 1. What is SyncSpace?

SyncSpace is a **real-time collaborative workspace**, similar to a mix of Notion (documents),
Google Docs (editing together), Miro (whiteboards) and Trello (Kanban boards).

"Real-time collaborative" means: if two people open the same page and type at the same time,
each person sees the other's text, cursor and selection appear **instantly**, and nothing gets lost
or overwritten.

### What a user can do
| Area | Features |
|---|---|
| Accounts | Register, log in, log out, edit profile and cursor colour, change password, see and sign out other sessions, Google sign-in (if configured) |
| Workspaces | Create, rename, delete, invite people by email, change roles, remove members, transfer ownership, leave, switch between workspaces |
| Documents | Create pages, whiteboards and Kanban boards; nest them in a tree; drag to move; rename; pick an emoji icon; make private; share with specific people; move to trash, restore, delete forever; search everything (Ctrl/⌘ K) |
| Rich text editor | Headings, bold, italic, underline, strikethrough, inline code, links, bullet/numbered/check lists, quotes, code blocks, dividers, images, tables, undo/redo, keyboard shortcuts |
| Collaboration | Live editing, live cursors with names and colours, "who is online" avatars, works across many browser tabs, keeps working offline and syncs when back online |
| Comments | Comment on selected text, reply, @mention people, resolve/reopen, delete |
| Version history | Automatic and manual snapshots, preview an old version, restore it |
| Notifications | For invitations, comments, replies, mentions, shares and card assignments; live pop-ups; read/unread |
| Whiteboard | Pen, rectangle, ellipse, arrow, sticky note, text, eraser, colours, stroke sizes, pan, zoom, undo/redo, see other people's mouse pointers |
| Kanban | Columns and cards, drag and drop, assignee, labels, due date, description |
| Files | Upload files (images, PDFs, Office files, text, zip), insert images into pages, browse and delete files |
| Activity | A feed of what happened in the workspace |

---

## 2. The big picture (architecture)

```
         Browser (the website)
  Next.js + React + Tiptap editor + Yjs
        │                        │
        │ normal requests        │ live connection
        │ (REST, /api/...)       │ (Socket.IO WebSocket)
        ▼                        ▼
 ┌──────────────────────────────────────────┐
 │            API server (backend)          │
 │  Express (REST)  +  Socket.IO (live)     │
 │  + Yjs sync engine (merges live edits)   │
 └──────────────┬──────────────┬────────────┘
                │              │
                ▼              ▼
          PostgreSQL         Redis
     (permanent storage)  (live coordination,
                           who is online)
```

- The **browser** shows the website. It talks to the server in two ways:
  1. **REST requests** (normal web requests like "give me my workspaces"),
  2. a **Socket.IO connection** — a connection that stays open so the server can push live
     changes to the browser immediately.
- The **API server** checks who you are, checks what you are allowed to do, saves data, and
  forwards live changes to everyone who has the same document open.
- **PostgreSQL** is the main database. Everything that must not be lost is saved here, including
  every edit to documents.
- **Redis** is a very fast in-memory store. It is used only for coordination: when you run more
  than one copy of the API server, Redis passes live messages between them. It also stores
  "who is online". Nothing important is stored only in Redis.

This style is called a **modular monolith**: one backend program, organised into separate modules
(auth, workspaces, documents, …). It is simpler to run than many small services
(microservices), and it can still run as several copies at once thanks to Redis.

---

## 3. Technologies and why each one is used

### Frontend (`apps/web`)
| Technology | What it does here |
|---|---|
| **Next.js 16** | The React framework. Provides pages/routing (the `src/app` folder) and forwards `/api/*` requests to the backend |
| **React 19** | Builds the user interface from components |
| **TypeScript** | JavaScript with types, catches mistakes before running |
| **Tailwind CSS 4** | Styling with small utility classes (e.g. `flex`, `p-4`) |
| **Radix UI (shadcn/ui style)** | Accessible building blocks for dialogs, menus, tooltips, tabs (in `src/components/ui`) |
| **TanStack Query** | Fetches data from the API, caches it, and refetches when it changes (`src/lib/queries.ts`) |
| **Zustand** | Small global stores: the logged-in user (`src/lib/auth-store.ts`) and online users (`src/lib/presence-store.ts`) |
| **Tiptap 3** | The rich text editor (built on ProseMirror) |
| **Yjs** | A **CRDT** — a data structure that lets many people edit the same document and always merges the changes the same way, with no conflicts |
| **y-indexeddb** | Saves a copy of each open document in the browser so offline edits survive a page reload |
| **socket.io-client** | The browser side of the live connection |
| **sonner** | Toast pop-up messages |

### Backend (`apps/api`)
| Technology | What it does here |
|---|---|
| **Node.js + Express 5** | Web server for REST endpoints |
| **Socket.IO 4.8** | Live connections (WebSockets) and "rooms" for sending messages to groups |
| **Yjs + y-protocols** | Server copy of each open document, and the standard messages for syncing it |
| **Zod 4** | Checks that incoming data has the right shape (validation) |
| **Prisma 7** | Talks to PostgreSQL with type-safe code; manages migrations |
| **argon2** | Securely hashes passwords |
| **jsonwebtoken** | Creates and checks login tokens (JWT) |
| **ioredis + @socket.io/redis-adapter** | Connects to Redis; lets several API copies share Socket.IO rooms |
| **multer** | Receives uploaded files |
| **helmet, cors, express-rate-limit** | Security headers, allowed origins, limiting request rates |
| **pino** | Structured (JSON) logging |
| **prom-client** | Metrics for monitoring (`/metrics`) |
| **nodemailer, @aws-sdk/client-s3, @sentry/node** | Optional: email, S3 file storage, error tracking (only active when configured) |

### Shared code (`packages/`)
| Package | Purpose |
|---|---|
| `packages/shared` | Code used by **both** frontend and backend: Zod validation schemas, TypeScript types for API responses, the list of Socket.IO events, role helpers, ordering helpers |
| `packages/collab-client` | The `SocketIOProvider` class that connects a Yjs document to the server. Used by the website **and** by the backend tests |

### Testing and tools
Vitest (unit/integration tests), Supertest (calls API endpoints in tests), Playwright (real
browser tests), ESLint (code rules), Prettier (formatting), Docker (runs PostgreSQL/Redis and
builds images), GitHub Actions (automatic checks on every push).

---

## 4. Folder structure

```
sync-space/
├── apps/
│   ├── api/                      Backend
│   │   ├── prisma/
│   │   │   ├── schema.prisma     Database tables (models)
│   │   │   ├── migrations/       SQL that creates/changes tables
│   │   │   └── seed.ts           Demo data
│   │   ├── src/
│   │   │   ├── index.ts          Starts the server, handles shutdown
│   │   │   ├── server.ts         Creates the HTTP server + Socket.IO
│   │   │   ├── app.ts            Express app: middleware + all routes
│   │   │   ├── config/env.ts     Reads and validates settings from .env
│   │   │   ├── lib/              Helpers: database, Redis, logging, tokens, passwords, storage, mail, metrics, audit
│   │   │   ├── middleware/       Auth check, validation, rate limits, error handling
│   │   │   ├── modules/          One folder per feature (auth, workspaces, documents, comments, ...)
│   │   │   └── realtime/         Socket.IO server, presence, Yjs sync engine
│   │   ├── test/                 Backend tests
│   │   └── scripts/load-test.ts  Performance test
│   └── web/                      Frontend
│       └── src/
│           ├── app/              Pages (each folder = a URL)
│           ├── components/       UI pieces (editor, whiteboard, kanban, sidebar, ui)
│           ├── lib/              API client, login state, socket, data hooks, real-time hooks
│           └── proxy.ts          Redirects logged-out users to /login
├── packages/
│   ├── shared/                   Shared schemas, types and socket events
│   └── collab-client/            Yjs ↔ Socket.IO provider
├── e2e/                          Playwright browser tests
├── infra/                        Caddy (web server) config, Postgres init script
├── docs/                         Deployment, operations, portfolio notes, screenshots
├── docker-compose.yml            Local PostgreSQL + Redis
└── docker-compose.prod.yml       Full production-like setup
```

---

## 5. The frontend

### Pages (folders inside `apps/web/src/app`)
| URL | File | What it shows |
|---|---|---|
| `/` | `app/page.tsx` | Landing page |
| `/login`, `/register` | `app/(auth)/login/page.tsx`, `app/(auth)/register/page.tsx` | Login and sign-up forms |
| `/invite/[token]` | `app/invite/[token]/page.tsx` | Accept a workspace invitation |
| `/w` | `app/w/page.tsx` | Opens your last workspace, or lets you create the first one |
| `/w/[workspaceId]` | `app/w/[workspaceId]/page.tsx` | Workspace home: quick create, recent documents, activity |
| `/w/[workspaceId]/d/[docId]` | `app/w/[workspaceId]/d/[docId]/page.tsx` | A page, whiteboard or board |
| `/w/[workspaceId]/settings` | `.../settings/page.tsx` | Workspace settings, invitations, members |
| `/w/[workspaceId]/files` | `.../files/page.tsx` | File browser and uploads |
| `/w/[workspaceId]/trash` | `.../trash/page.tsx` | Trash |
| `/settings` | `app/settings/page.tsx` | Your account: profile, password, sessions |

`app/w/[workspaceId]/layout.tsx` wraps every workspace page with the **sidebar**
(`components/shell/sidebar.tsx`).

### How the frontend gets data
- **REST data** goes through `api()` in `src/lib/api.ts`, wrapped in TanStack Query hooks in
  `src/lib/queries.ts` (for example `useDocuments`, `useComments`, `useBoard`).
- The browser calls `/api/...` on the **same address as the website** (localhost:3000).
  `next.config.ts` has a **rewrite** that forwards those requests to the API (localhost:4000). This
  keeps login cookies simple and secure.
- **Live events** come through one shared Socket.IO connection (`src/lib/socket.ts`). Hooks in
  `src/lib/realtime.ts` listen to events (like "a comment changed") and tell TanStack Query to
  refetch the affected data.
- **Live document content** (text, whiteboard shapes) uses Yjs. `useCollabDoc` in
  `src/lib/collab.ts` creates a Yjs document, connects it to the server with `SocketIOProvider`,
  and to IndexedDB for offline storage.

### Protecting pages
- `src/proxy.ts` runs before pages load: if the `ss_session` cookie is missing it redirects
  `/w/...` and `/settings` to `/login`. This is only for convenience.
- `components/app/auth-gate.tsx` restores the login on page load (by calling
  `/api/auth/refresh`) and shows the login page if that fails.
- The **real** protection is on the server: every API request and socket message is checked there.

---

## 6. The backend

### How a REST request flows
```
Request → app.ts middleware (request id, logging, metrics, helmet, cors, JSON, cookies)
        → rate limiter (apiLimiter)
        → route in modules/<feature>/<feature>.routes.ts
             → requireAuth (checks the JWT)
             → body()/param()/query() validate input with Zod
             → access check (requireMember / requireDocRole)
             → Prisma reads/writes PostgreSQL
             → emit a Socket.IO event if others should know
        → JSON response   (or errorHandler turns errors into a safe JSON error)
```

### Modules (`apps/api/src/modules`)
| Module | Responsibility |
|---|---|
| `auth` | Register, login, refresh, logout, profile, password, sessions, Google OAuth, cookies |
| `workspaces` | Workspaces, members, roles, ownership, starter content for new workspaces |
| `invitations` | Creating, listing, revoking and accepting invitations |
| `documents` | Document tree, create/move/rename/trash/restore/delete, sharing, search, **permission rules** (`access.ts`) |
| `versions` | Saving, listing, previewing and restoring versions |
| `comments` | Comment threads, replies, mentions, resolve |
| `notifications` | Creating notifications and sending them live; reading/marking them |
| `boards` | Kanban columns and cards |
| `files` | Uploads and secure downloads |
| `activity` | Workspace activity feed |
| `health` | `/health`, `/ready`, `/metrics` |
| `users` | Converting user rows into safe response objects (never includes password hash) |

### The real-time part (`apps/api/src/realtime`)
| File | What it does |
|---|---|
| `socket.ts` | Creates the Socket.IO server, checks the login token on connect, handles joining workspaces/documents, forwards Yjs messages, heartbeats, disconnects |
| `yjs/manager.ts` | Keeps one in-memory Yjs document per open document, applies edits, broadcasts them, saves them, shares them with other servers through Redis |
| `yjs/persistence.ts` | Loads documents from PostgreSQL, appends edits, compacts old edits into a snapshot |
| `yjs/content.ts` | Builds starter page content, extracts plain text for search, restores versions |
| `presence.ts` | Stores who is online (Redis or memory) and returns the list |
| `emitter.ts` | Small helpers so normal REST code can send socket events (`emitToDoc`, `emitToUser`, …) |

---

## 7. The database

The tables are defined in `apps/api/prisma/schema.prisma` (17 models).

| Model | Stores |
|---|---|
| `User` | Account: email, name, password hash, Google id, avatar, cursor colour, last seen |
| `RefreshToken` | Login sessions (only a **hash** of each refresh token), grouped into "families" |
| `Workspace` | A team space |
| `WorkspaceMember` | Who is in which workspace and their role (`OWNER`, `ADMIN`, `MEMBER`, `GUEST`) |
| `Invitation` | Email invitations (hashed token, role, expiry, accepted/revoked) |
| `Document` | A page, whiteboard or board: title, icon, parent (for the tree), position, visibility, plain text for search, soft-delete date |
| `DocumentPermission` | A person's explicit role on one document (`EDITOR`, `COMMENTER`, `VIEWER`) |
| `YUpdate` | Every saved batch of edits to a document (binary Yjs data) |
| `YSnapshot` | The compacted full state of a document |
| `DocumentVersion` | Version history snapshots (never changed after creation) |
| `Comment` | Comments and replies |
| `Notification` | Each user's notifications and read status |
| `BoardColumn`, `BoardCard` | Kanban data |
| `Attachment` | Uploaded file information (the file itself is on disk or in S3) |
| `Activity` | Workspace activity feed |
| `AuditLog` | Security events (logins, failed logins, role changes, deletions …) |

Important ideas:
- **Everything is a `Document`.** Pages, whiteboards and boards share one table with a `type`
  column, so they all get the same tree, permissions, trash, search and comments.
- **Documents' content is not a text column.** Page and whiteboard content is Yjs binary data
  stored in `YUpdate` + `YSnapshot`. A plain-text copy (`searchText`) is kept for search.
- A **full-text search index** is created in the second migration
  (`prisma/migrations/*_search_index/migration.sql`).

---

## 8. The API

All REST endpoints start with `/api`. Mount points are in `apps/api/src/app.ts`.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET/PATCH /auth/me`, `POST /auth/change-password`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `GET /auth/providers`, `GET /auth/google`, `GET /auth/google/callback` |
| Workspaces | `GET/POST /workspaces`, `GET/PATCH/DELETE /workspaces/:wid`, `GET /workspaces/:wid/members`, `PATCH/DELETE /workspaces/:wid/members/:uid`, `POST /workspaces/:wid/leave`, `POST /workspaces/:wid/transfer-ownership` |
| Invitations | `GET/POST /workspaces/:wid/invitations`, `DELETE /workspaces/:wid/invitations/:id`, `GET /invitations/:token`, `POST /invitations/:token/accept` |
| Documents | `GET/POST /workspaces/:wid/documents` (`?trash=1` for trash), `GET /workspaces/:wid/search?q=`, `GET/PATCH/DELETE /documents/:id`, `POST /documents/:id/move`, `POST /documents/:id/restore`, `DELETE /documents/:id/permanent`, `GET/POST /documents/:id/permissions`, `DELETE /documents/:id/permissions/:uid` |
| Versions | `GET/POST /documents/:id/versions`, `GET /documents/:id/versions/:vid`, `POST /documents/:id/versions/:vid/restore` |
| Comments | `GET/POST /documents/:id/comments`, `PATCH/DELETE /comments/:cid`, `POST /comments/:cid/resolve`, `POST /comments/:cid/reopen` |
| Notifications | `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/:nid/read`, `POST /notifications/read-all` |
| Boards | `GET /documents/:id/board`, `POST /documents/:id/board/columns`, `POST /documents/:id/board/cards`, `PATCH/DELETE /board/columns/:colId`, `PATCH/DELETE /board/cards/:cardId` |
| Files | `GET/POST /workspaces/:wid/files`, `GET /files/:fid/content`, `DELETE /files/:fid` |
| Activity | `GET /workspaces/:wid/activity` |
| Health (no `/api` prefix) | `GET /health`, `GET /ready`, `GET /metrics` |

Errors always look like `{ "error": { "code": "...", "message": "..." } }`.

### Socket.IO events
Defined in `packages/shared/src/socket.ts`.

**Browser → server:** `workspace:join`, `workspace:leave`, `doc:join`, `doc:leave`, `yjs:sync`,
`yjs:awareness`, `presence:heartbeat`.

**Server → browser:** `yjs:sync`, `yjs:awareness`, `yjs:awareness-query`, `presence:doc`,
`presence:workspace`, `notification:new`, `comment:changed`, `board:changed`, `tree:changed`,
`document:changed`, `doc:access-changed`, `version:restored`, `workspace:changed`.

**Rooms** (groups of connections): `user:<id>` (all tabs of a user), `ws:<id>` (people viewing a
workspace), `doc:<id>` (people with a document open).

---

## 9. How the main things work (simple explanations)

### Logging in
1. You send email + password to `POST /api/auth/login`.
2. The server checks the password against the argon2 hash.
3. It returns an **access token** (a JWT that lasts 15 minutes) and sets a **refresh token** in a
   secure `httpOnly` cookie (lasts 30 days, JavaScript cannot read it).
4. The website keeps the access token **only in memory** and sends it with each request
   (`Authorization: Bearer ...`).
5. When the access token is about to expire, the website calls `/api/auth/refresh`. The server
   **replaces** the refresh token with a new one each time (rotation). If an old, already-replaced
   refresh token is ever used again, the server assumes it was stolen and logs out that whole
   session family.

### Permissions
Every document request asks: "what role does this user have on this document?"
(`computeDocRole` in `apps/api/src/modules/documents/access.ts`):
- Not a member of the workspace → **no access** (the server answers 404, so outsiders cannot even
  tell the document exists).
- Workspace owner/admin → editor.
- Member → editor of workspace-visible documents and of private documents they created.
- Guest → only documents explicitly shared with them.
- An explicit share can give a higher role.

### Real-time editing (the heart of the project)
1. When you open a page, the browser creates a **Yjs document** and a `SocketIOProvider`.
2. It sends `doc:join`. The server checks your role and loads the document from PostgreSQL into
   memory (if it is not already loaded).
3. Browser and server exchange **"what do you have?"** messages (Yjs *sync step 1 and 2*) so both
   end up with the same content — including any edits you made while offline.
4. When you type, Tiptap changes the Yjs document; the provider sends the small change
   (an *update*) to the server.
5. The server applies it, **sends it to everyone else in the room**, publishes it to Redis for
   other server copies, and adds it to a buffer that is saved to PostgreSQL every 400 ms.
6. Viewers and commenters can receive updates, but the server **drops** any edit they send.

Because Yjs is a CRDT, it does not matter in which order edits arrive — every copy ends up
identical.

### Live cursors and presence
- **Cursors**: Yjs "awareness" messages carry your name, colour and cursor position. The server
  only relays them. Tiptap's `CollaborationCaret` extension draws other people's cursors.
- **Online users**: when you join a workspace or document, the server writes an entry (with a
  timestamp) into Redis. Browsers send a heartbeat every 15 seconds. Entries older than
  45 seconds are ignored. Several tabs of the same person count as one person.

### Saving and loading documents
- Edits are appended as rows to `YUpdate`.
- When a document has 100 new rows, or when the last person leaves it, the rows are **compacted**
  into one `YSnapshot`.
- Loading = snapshot + any newer rows.

### Version history
- An **AUTO** version is saved at most every 10 minutes while editing, and when an editing
  session ends. You can also save a **named** version.
- **Restore** never deletes anything: it saves the current state (PRE_RESTORE), copies the old
  content into the live document as a normal new change (so everyone sees it immediately), and
  saves a RESTORE version.

### Comments, notifications, Kanban
These are normal database data. After a change, the server sends a small socket event
(`comment:changed`, `board:changed`, …) to everyone in the document room, and their browsers
refetch the data. Notifications are saved first, then pushed to the user's `user:<id>` room.

### Files
Uploads go to `POST /api/workspaces/:wid/files`. The server checks the file type is allowed, that
the file's **actual bytes** match that type (so a renamed `.exe` is rejected), and the size
(10 MB default). Files are stored on disk (`uploads/`) or in S3, and downloaded through an endpoint
that checks permissions.

---

## 10. Security summary

| Protection | Where |
|---|---|
| Password hashing (argon2id) | `apps/api/src/lib/password.ts` |
| Short-lived access tokens + rotating refresh tokens with reuse detection | `apps/api/src/modules/auth/auth.service.ts` |
| Secure cookies (`httpOnly`, `SameSite=Lax`, `Secure` in production) | `apps/api/src/modules/auth/cookies.ts` |
| CSRF protection for cookie-based endpoints (custom header + origin check) | `requireCsrfHeader` in `cookies.ts` |
| Input validation with Zod | `packages/shared/src/schemas.ts`, `apps/api/src/middleware/validate.ts` |
| Rate limiting (HTTP and socket messages) | `apps/api/src/middleware/rateLimit.ts`, `allow()` in `realtime/socket.ts` |
| Permission checks on every request and socket message | `modules/documents/access.ts`, `modules/workspaces/access.ts` |
| Workspace isolation (404 for other people's data) | same files |
| Safe uploads (type allowlist + content check + size limit) | `apps/api/src/lib/storage.ts`, `modules/files/files.routes.ts` |
| Security headers (helmet on the API, CSP etc. on the website) | `apps/api/src/app.ts`, `apps/web/next.config.ts` |
| Safe error messages (no stack traces) | `apps/api/src/middleware/error.ts` |
| Audit log of security events | `apps/api/src/lib/audit.ts` |
| SQL injection protection (Prisma, parameterised raw SQL) | everywhere database is used |

---

## 11. Testing

| Test type | Where | What it proves |
|---|---|---|
| Unit | `packages/shared/src/shared.test.ts`, `apps/web/src/lib/utils.test.ts` | Small helper functions work |
| API integration | `apps/api/test/auth.test.ts`, `workspaces-documents.test.ts`, `features.test.ts` | Endpoints work with a real database, permissions are enforced |
| Real-time | `apps/api/test/collab.test.ts` | Edits converge, viewers can't write, offline edits recover, data survives a restart, cursors and presence work, restore works |
| Distributed | `apps/api/test/distributed.test.ts` | Two separate server processes stay in sync through Redis, and no data is lost when one is killed |
| End-to-end | `e2e/collaboration.spec.ts` | Two users in two real browsers collaborate |
| Load | `apps/api/scripts/load-test.ts` | Speed and correctness with many clients |

---

## 12. Deployment and monitoring

- `apps/api/Dockerfile` and `apps/web/Dockerfile` build production images.
- `docker-compose.prod.yml` runs Caddy → 2 API copies → web app, with PostgreSQL and Redis.
- `apps/api/railway.json` and `apps/web/vercel.json` are configs for Railway and Vercel.
- `.github/workflows/ci.yml` runs formatting, lint, type checks, tests, builds, Playwright and
  Docker builds on every push.
- Monitoring: `/health` (is it alive), `/ready` (are the database and Redis reachable),
  `/metrics` (Prometheus numbers), JSON logs, optional Sentry.

More detail: `docs/DEPLOYMENT.md`, `docs/OPERATIONS.md`, `ARCHITECTURE.md`, `DECISIONS.md`.
