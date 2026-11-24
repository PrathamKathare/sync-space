# SyncSpace — Code Walkthrough

This document walks through the **important files and functions** and follows the **flow of each
major feature** through the real code. Code blocks are copied from the project (sometimes
shortened with `…`). Line numbers are approximate — search for the function name if a file has
changed.

Read it with the code open next to you.

---

## 0. A map of the most important files

| File | Why it matters |
|---|---|
| `apps/api/src/index.ts` | Starts the backend and shuts it down cleanly |
| `apps/api/src/server.ts` | `startServer()` creates the HTTP server and Socket.IO |
| `apps/api/src/app.ts` | `createApp()` sets up Express middleware and mounts every route |
| `apps/api/src/config/env.ts` | Reads `.env` and validates it with Zod |
| `apps/api/src/modules/auth/auth.service.ts` | Register, login, refresh-token rotation |
| `apps/api/src/modules/documents/access.ts` | **The permission rules** for documents |
| `apps/api/src/realtime/socket.ts` | `createSocketServer()` — all live-connection handlers |
| `apps/api/src/realtime/yjs/manager.ts` | `SharedDoc` and `CollabManager` — the collaboration engine |
| `apps/api/src/realtime/yjs/persistence.ts` | Saving/loading/compacting document edits |
| `packages/collab-client/src/index.ts` | `SocketIOProvider` — the browser side of syncing |
| `packages/shared/src/schemas.ts` | Zod validation shared by frontend and backend |
| `packages/shared/src/socket.ts` | List of socket events and room names |
| `apps/web/src/lib/api.ts` | `api()` — every REST call from the website |
| `apps/web/src/lib/collab.ts` | `useCollabDoc()` — creates the Yjs document for a page |
| `apps/web/src/components/document/document-view.tsx` | `DocumentView` — the screen for one page/whiteboard/board |
| `apps/web/src/components/editor/page-editor.tsx` | `PageEditor` — the Tiptap editor |

---

## 1. Backend startup

### `apps/api/src/index.ts`
```ts
const server = await startServer(env.PORT);
logger.info({ port: server.port, env: env.NODE_ENV, redis: Boolean(env.REDIS_URL) }, 'SyncSpace API listening');
…
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
```
When you press Ctrl + C (SIGINT), `shutdown()` calls `server.close()`, which **saves every open
document to the database** before the process exits (see `collab.closeAll()` in `server.ts`).

### `apps/api/src/server.ts` → `startServer(port)`
```ts
const app = createApp();
const http = createServer(app);
const io = createSocketServer(http);
```
The same HTTP server handles REST requests (Express) and WebSocket connections (Socket.IO).

### `apps/api/src/config/env.ts`
All settings are read from `process.env` and checked with a Zod schema. If something is wrong
(e.g. `JWT_ACCESS_SECRET` shorter than 32 characters) the server prints the problem and exits
instead of running in a broken state. Example of a default value:
```ts
YJS_FLUSH_INTERVAL_MS: z.coerce.number().int().positive().default(400),
```

### `apps/api/src/app.ts` → `createApp()`
Middleware runs in this order: request id → pino HTTP logging → metrics timer → `helmet`
(security headers) → `cors` (only allowed origins) → `express.json({ limit: '1mb' })` →
`cookieParser()` → health routes → `/api` router (with `apiLimiter`) → `notFoundHandler` →
`errorHandler`.

Routes are mounted like this:
```ts
api.use('/auth', authRouter);
api.use('/workspaces', workspacesRouter);
api.use('/workspaces/:wid/invitations', workspaceInvitationsRouter);
api.use('/workspaces/:wid', workspaceDocumentsRouter);
…
api.use('/documents/:id/versions', versionsRouter);
api.use('/documents/:id/comments', documentCommentsRouter);
…
app.use('/api', api);
```

---

## 2. Anatomy of one REST request

Example: renaming a document — `PATCH /api/documents/:id` in
`apps/api/src/modules/documents/documents.routes.ts`.

```ts
documentsRouter.patch('/:id', async (req, res) => {
  const uid = userId(req);                                            // 1. who is calling
  const access = await requireDocRole(param(req, 'id'), uid, 'EDITOR'); // 2. allowed?
  const input = body(req, updateDocumentSchema);                      // 3. validate input
  …
  const updated = await prisma.document.update({ where: { id: access.doc.id }, data: … }); // 4. save
  emitToDoc(updated.id, 'document:changed', { docId: updated.id, title: updated.title, icon: updated.icon }); // 5. tell others
  emitToWorkspace(updated.workspaceId, 'tree:changed', { … });
  …
  res.json({ document: docs.toDocumentDTO(updated, access.role) });  // 6. respond
});
```

The helpers used:

| Helper | File | What it does |
|---|---|---|
| `requireAuth` | `middleware/auth.ts` | Reads `Authorization: Bearer <token>`, verifies the JWT, sets `req.auth` (applied with `documentsRouter.use(requireAuth)`) |
| `userId(req)` | `middleware/auth.ts` | Returns the logged-in user id |
| `param(req, 'id')` | `middleware/validate.ts` | Checks the URL id is a UUID |
| `body(req, schema)` | `middleware/validate.ts` | Validates `req.body` with a Zod schema; throws a 400 error if invalid |
| `requireDocRole` | `modules/documents/access.ts` | 404 if no access, 403 if role too low |
| `emitToDoc` / `emitToWorkspace` | `realtime/emitter.ts` | Sends a socket event to a room |

**Errors:** any thrown `AppError` (from `lib/errors.ts`, e.g. `notFound()`, `forbidden()`) is turned
into JSON by `errorHandler` in `middleware/error.ts`. Unknown errors become a generic
`500 { code: 'INTERNAL', message: 'Something went wrong' }` — details only go to the logs.
Express 5 automatically catches errors thrown in `async` handlers, so no try/catch is needed in
each route.

---

## 3. Authentication flow

### Register / login — `apps/api/src/modules/auth/auth.service.ts`
- `register()` checks the email is free, hashes the password with `hashPassword()`
  (`lib/password.ts`, argon2id), creates the user with a colour from `colorForId()`, writes an
  audit entry, then calls `issueSession()`.
- `login()` looks up the user. If the user does not exist it still runs `burnPasswordCheck()` so
  the response takes about the same time — this stops attackers discovering which emails exist.
  Both "wrong email" and "wrong password" give the same message: `Invalid email or password`.
- `issueSession()` creates a random refresh token, stores only its **SHA-256 hash** in
  `RefreshToken`, and signs a JWT access token with `signAccessToken()` (`lib/tokens.ts`).

### Cookies — `apps/api/src/modules/auth/cookies.ts` → `setSessionCookies()`
| Cookie | Content | Path | Readable by JavaScript? |
|---|---|---|---|
| `ss_rt` | refresh token | `/api/auth` | No (`httpOnly`) |
| `ss_session` | just `1` (a hint "probably logged in") | `/` | Yes |
| `ss_at` | access token, used only so `<img>` tags can load private uploads | `/api/files` | No |

### Refresh with rotation and reuse detection — `refresh()`
```ts
if (token.revokedAt) {
  // Revoked by logout / session revocation (no successor): simply invalid, not a theft signal.
  if (!token.replacedById) throw unauthorized('Session expired');
  const withinGrace = Date.now() - token.revokedAt.getTime() < ROTATION_GRACE_MS;
  if (withinGrace) { … return a new access token … }   // two tabs refreshed at the same moment
  await prisma.refreshToken.updateMany({
    where: { familyId: token.familyId, revokedAt: null },
    data: { revokedAt: new Date() },                     // THEFT: kill the whole session family
  });
  await audit('auth.refresh_reuse_detected', { … });
  throw unauthorized('Session expired');
}
```
Then, inside a transaction, it creates the next token and revokes the current one **only if it is
still unrevoked** (`updateMany({ where: { id: token.id, revokedAt: null } })`). If two requests
race, only one wins; the loser gets an access token through the "grace" path.

`POST /auth/refresh` and `/auth/logout` also go through `requireCsrfHeader`, which requires the
header `x-syncspace-csrf: 1` and an allowed `Origin`.

### The website side — `apps/web/src/lib/api.ts`
```ts
const res = await fetch(`/api${path}`, { method: …, headers, body, credentials: 'include', … });
if (res.status === 401 && retry && !path.startsWith('/auth/login') && !path.startsWith('/auth/register')) {
  const refreshed = await refreshSession();
  if (refreshed) return api<T>(path, opts, false);   // retry once with the new token
  onSessionExpired?.();                              // send user to /login
}
```
- The access token is a plain variable (`let accessToken`) — **in memory only**, never in
  localStorage.
- `refreshSession()` makes sure only **one** refresh runs at a time, and uses
  `navigator.locks` so different tabs don't refresh at the same moment.
- `setAccessToken()` schedules an automatic refresh one minute before the token expires.
- `useAuth` in `lib/auth-store.ts` (Zustand) stores the user and login status; `bootstrap()`
  restores the session on page load by calling `refreshSession()`.

---

## 4. Permissions

### Workspace level — `apps/api/src/modules/workspaces/access.ts`
`requireMember(workspaceId, userId, minRole)` loads the membership. No membership → **404**
(not 403), so a stranger cannot even confirm that a workspace id exists. Role too low → 403.

### Document level — `apps/api/src/modules/documents/access.ts`
```ts
export function computeDocRole(doc, userId, workspaceRole, explicit): DocRole | null {
  if (!workspaceRole) return null; // workspace isolation: non-members never get access
  if (workspaceRole === 'OWNER' || workspaceRole === 'ADMIN') return 'EDITOR';
  let base: DocRole | null = null;
  if (workspaceRole === 'MEMBER') {
    if (doc.visibility === 'WORKSPACE' || doc.createdById === userId) base = 'EDITOR';
  }
  return maxDocRole(base, explicit);
}
```
- `getDocAccess()` loads the document, the user's membership and explicit permission in **one
  query**, then calls `computeDocRole()`.
- `requireDocRole()` throws 404/403.
- `requireStructuralRights()` additionally blocks **guests** from moving, deleting or sharing.
- The same `computeDocRole()` is used for the document list, search, mentions, and the socket
  `doc:join` — one rule, used everywhere.

Role order helpers (`hasDocRole`, `maxDocRole`, `hasWorkspaceRole`) live in
`packages/shared/src/enums.ts`.

---

## 5. Real-time collaborative editing (the most important flow)

### Step 1 — The browser creates the Yjs document
`apps/web/src/lib/collab.ts` → `useCollabDoc(docId, user)`:
```ts
const doc = new Y.Doc();
const idb = new IndexeddbPersistence(`${IDB_PREFIX}${docId}`, doc);   // offline copy
const provider = new SocketIOProvider(getSocket(), docId, doc);       // server connection
```
It also sets the awareness field `user` (name + colour) so others can label your cursor, and
deletes the offline copy if access is denied.

`getSocket()` in `apps/web/src/lib/socket.ts` creates **one** Socket.IO connection per tab:
```ts
const s: AppSocket = io(SOCKET_URL || window.location.origin, {
  transports: ['websocket'],
  reconnection: true,
  auth: (cb) => cb({ token: getAccessToken() }),   // fresh token on every (re)connect
});
```

### Step 2 — The socket is authenticated
`apps/api/src/realtime/socket.ts` → inside `createSocketServer()`:
```ts
io.use(async (socket, next) => {
  const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
  const claims = typeof token === 'string' ? verifyAccessToken(token) : null;
  if (!claims) return next(new Error('unauthorized'));
  …
});
```
If the token is expired, the browser gets `unauthorized`, refreshes the token and reconnects
(the `connect_error` handler in `lib/socket.ts`).

### Step 3 — Joining the document
Browser — `SocketIOProvider.join()` in `packages/collab-client/src/index.ts`:
```ts
this.socket.emit('doc:join', { docId: this.docId }, (res) => {
  if (!res.ok) { … this.setStatus('denied'); return; }
  this.role = res.role;
  this.setStatus('connected');
  const enc = encoding.createEncoder();
  syncProtocol.writeSyncStep1(enc, this.doc);   // "here is what I already have"
  this.send(encoding.toUint8Array(enc));
  …
});
```
Server — the `doc:join` handler in `realtime/socket.ts`:
```ts
const access = await getDocAccess(docId, user.id);
if (!access) { …; return ack({ ok: false, error: 'not found' }); }
socket.data.docs.set(docId, { role: access.role, checkedAt: Date.now() });
if (access.doc.type !== 'BOARD') {
  const shared = await collab.acquire(docId, socket.id);   // load doc into memory
  …
  await socket.join(room);
  ack({ ok: true, role: access.role });
  collab.greet(shared, socket);                            // send server's SyncStep1 + cursors
}
await setPresence(docScope(docId), socket.id, presenceEntry);
await broadcastDocPresence(docId);
```

### Step 4 — Loading the document on the server
`CollabManager.acquire()` → `load()` in `realtime/yjs/manager.ts`:
- If several people join at the same time, the document is loaded **once** (the `loading` map
  stores the in-progress promise).
- `loadState()` in `persistence.ts` reads the `YSnapshot` plus all `YUpdate` rows newer than the
  snapshot's `lastUpdateId`, and merges them.
- Updates that arrive from other servers **while loading** are kept in `buffered` and applied
  afterwards, so nothing is missed.

### Step 5 — The sync handshake
Both sides use the standard `y-protocols/sync` messages:
1. Browser sends **SyncStep1** (its state vector — a summary of what it has).
2. Server replies **SyncStep2** (exactly the edits the browser is missing).
3. Server also sent its own SyncStep1 in `greet()`, so the browser replies with SyncStep2 containing
   edits the **server** is missing — this is how **offline edits** get uploaded.

Browser side — `onSync` in `packages/collab-client/src/index.ts`:
```ts
const type = syncProtocol.readSyncMessage(decoder, encoder, this.doc, this);
if (encoding.length(encoder) > 0) this.send(encoding.toUint8Array(encoder));
if (type === syncProtocol.messageYjsSyncStep2) this.setSynced(true);
```

### Step 6 — Typing
Tiptap's `Collaboration` extension writes your keystrokes into the Yjs document. The provider
notices and sends the change:
```ts
private onDocUpdate = (update: Uint8Array, origin: unknown): void => {
  if (origin === this) return; // came from the server — don't echo it back
  const enc = encoding.createEncoder();
  syncProtocol.writeUpdate(enc, update);
  this.send(encoding.toUint8Array(enc));
};
```

### Step 7 — The server checks permission and applies the edit
`socket.on('yjs:sync', …)` in `realtime/socket.ts` validates the message, checks the socket really
is in the document room, and calls:
```ts
handleSync(shared: SharedDoc, socket: Socket, payload: Uint8Array, canWrite: boolean): void {
  const peek = decoding.createDecoder(payload);
  const messageType = decoding.readVarUint(peek);
  if (messageType !== syncProtocol.messageYjsSyncStep1 && !canWrite) {
    yjsRejected.inc();
    return;                       // viewers/commenters may ask for data, but never write
  }
  …
  syncProtocol.readSyncMessage(decoder, encoder, shared.doc, socket);
  …
}
```

### Step 8 — The server broadcasts, shares and saves
When the server's Yjs document changes, `SharedDoc.onUpdate` runs:
```ts
private onUpdate = (update: Uint8Array, origin: unknown): void => {
  if (origin === LOADED) return;      // came from the database — nothing to do
  if (origin === REMOTE) {            // came from another server via Redis
    this.enqueue(update);             // save a copy too (in case that server crashes)
    return;
  }
  …
  (isSocket ? target.except((origin as Socket).id) : target).emit('yjs:sync', { docId: this.id, payload });
  if (redisPub) redisPub.publish(CHANNEL, JSON.stringify({ i: INSTANCE_ID, d: this.id, u: … }));
  this.changedSinceVersion = true;
  this.enqueue(update);
};
```
- `target.except(sender)` → everyone in the room **except** the person who typed.
- Because of the Redis adapter, `io.to(room)` reaches people connected to **other** server copies
  too.
- The Redis channel `syncspace:yjs:update` keeps the other servers' in-memory copies up to date.
  `CollabManager.start()` subscribes to it and calls `applyRemote()`.

### Step 9 — Saving to PostgreSQL
`enqueue()` puts the update in a buffer and starts a 400 ms timer. `flush()` then:
```ts
await appendUpdate(this.id, batch.length === 1 ? batch[0]! : Y.mergeUpdates(batch));
```
- Many keystrokes become **one** database row.
- If the database write fails, the batch is put back and retried after 2 seconds.
- After 100 rows, `compact()` (in `persistence.ts`) merges everything into `YSnapshot` and deletes
  the old rows. It runs inside a transaction protected by
  `pg_try_advisory_xact_lock(hashtext(documentId))`, so two servers never compact the same
  document at the same time.
- Every ~15 seconds the plain text is extracted (`extractText()` in `content.ts`) into
  `Document.searchText` for search.
- `maybeAutoVersion()` creates an AUTO version at most every 10 minutes.

### Step 10 — Leaving
`release()` removes the person; their cursor is removed from awareness. When nobody is left, the
document is unloaded after 15 seconds (`UNLOAD_DELAY_MS`): `close()` flushes, compacts, updates
search text and may save a final AUTO version.

---

## 6. The editor

### `apps/web/src/components/editor/extensions.ts` → `buildExtensions()`
```ts
StarterKit.configure({
  undoRedo: false,          // Yjs provides collaborative undo (you only undo your own changes)
  heading: { levels: [1, 2, 3] },
  link: { openOnClick: false, autolink: true, protocols: ['http', 'https', 'mailto'], … },
}),
TaskList, TaskItem.configure({ nested: true }),
TableKit.configure({ table: { resizable: true } }),
Image.configure({ allowBase64: false, inline: false }),
Placeholder.configure({ … }),
Collaboration.configure({ document: opts.doc, field: PAGE_FIELD }),   // binds editor ↔ Yjs
…
exts.push(CollaborationCaret.configure({ provider: opts.provider, user: opts.user })); // live cursors
```
`PAGE_FIELD = 'default'` must match the server's `PAGE_FIELD` in
`apps/api/src/realtime/yjs/content.ts`, because the server also builds starter content and extracts
search text from that same field.

### `page-editor.tsx` → `PageEditor`
Creates the Tiptap editor with `useEditor`, makes it read-only for non-editors
(`editor.setEditable(editable)`), and exposes `focusText()` so clicking a comment's quote selects
that text in the document.

### `toolbar.tsx` → `Toolbar`
Each button calls a Tiptap command, e.g. `chain().toggleBold().run()`. Image upload calls
`uploadFile()` then `chain().setImage({ src: att.url, … })`. The "Comment" button takes the
selected text and opens the comments panel with it.

### `components/document/document-view.tsx` → `DocumentView`
Decides what to show for a document:
- `BOARD` → `KanbanBoard` (no Yjs).
- `WHITEBOARD` → `WhiteboardView`.
- `PAGE` → `PageEditor`.

It also shows the title input, icon picker, sync status (`ConnectionBadge`), online avatars, and
the Comments / History panels and Share dialog.

---

## 7. Live cursors and presence

**Cursors:** `SocketIOProvider` sends awareness updates (`yjs:awareness`). On the server,
`handleAwareness()` applies them to a server-side `Awareness` object, and
`SharedDoc.onAwarenessUpdate` relays them to the room. The server remembers which awareness ids
belong to which socket (`holders`), so when that socket leaves it can broadcast "remove this
cursor". When someone joins, `greet()` sends `yjs:awareness-query` so existing users (even on other
servers) re-announce their cursor.

**Presence:** `apps/api/src/realtime/presence.ts`
- `setPresence(scope, socketId, entry)` stores `{ userId, name, color, avatarUrl, ts }` in a Redis
  hash `presence:<scope>` (or in memory without Redis).
- `listPresence(scope)` ignores entries older than 45 seconds and **groups by user**, counting
  `connections` (tabs).
- Browsers send `presence:heartbeat` every 15 seconds (`lib/socket.ts`).
- A timer in `socket.ts` re-broadcasts presence every 20 seconds when it changes (e.g. after a
  crashed server's entries expire).

On the website, `useDocumentRealtime` / `useWorkspaceRealtime` (`lib/realtime.ts`) store the lists in
`usePresence` (`lib/presence-store.ts`), and `PresenceAvatars` draws them.

---

## 8. Version history

### Saving — `POST /documents/:id/versions` (`modules/versions/versions.routes.ts`)
```ts
const state = await collab.withDoc(access.doc.id, (shared) => Y.encodeStateAsUpdate(shared.doc));
const v = await createVersion({ documentId: access.doc.id, state, title: access.doc.title, reason: 'MANUAL', label, createdById: uid });
```
`createVersion()` (`versions.service.ts`) picks the next version number and retries if two saves
happen at once (the database has a unique constraint on `documentId + number`).

### Restoring — `POST /documents/:id/versions/:vid/restore`
1. Save the current state as a `PRE_RESTORE` version.
2. Load the old version into a temporary `Y.Doc`.
3. Call `replaceContent()` from `realtime/yjs/content.ts`:
```ts
target.transact(() => {
  if (type === 'PAGE') {
    const dst = target.getXmlFragment(PAGE_FIELD);
    const src = source.getXmlFragment(PAGE_FIELD);
    if (dst.length > 0) dst.delete(0, dst.length);
    const clones = src.toArray().map((n) => (n as Y.XmlElement | Y.XmlText).clone());
    if (clones.length) dst.insert(0, clones);
  } else { … same idea for whiteboard shapes … }
}, origin);
```
This is a **normal new edit** to the live document, so it is broadcast to everyone and saved like
any other edit.
4. Save a `RESTORE` version pointing to the restored one (`restoredFromId`).

No version is ever deleted or changed.

On the website, `HistoryPanel` (`components/editor/history-panel.tsx`) lists versions and shows a
read-only preview using `ReadOnlyPage` (Tiptap without a provider) or a read-only `WhiteboardView`.

---

## 9. Comments, mentions and notifications

### Creating a comment — `modules/comments/comments.routes.ts`
- Requires the `COMMENTER` role.
- Replies can only be one level deep (`Replies cannot be nested further`).
- **Mentions:** the browser sends `mentionIds`. The server keeps only users who can actually see
  the document (it runs `computeDocRole` for each). Then it calls `notify()` with type `MENTION`.
- Reply → everyone in the thread gets a `REPLY` notification; new thread → the document's creator
  gets a `COMMENT` notification.
- Finally `emitToDoc(docId, 'comment:changed', …)` tells open browsers to refetch comments.

### `notify()` — `modules/notifications/notifications.service.ts`
1. Removes the actor from the recipients (you never notify yourself).
2. Saves rows with `prisma.notification.createManyAndReturn`.
3. Sends each one live with `emitToUser(userId, 'notification:new', …)`.
Errors are logged but never break the original request.

### Website
`CommentsPanel` (`components/editor/comments-panel.tsx`) has a `Composer` with `@` autocomplete:
typing `@` shows matching workspace members; choosing one inserts `@Name` and remembers the id.
`useGlobalRealtime` (`lib/realtime.ts`) shows a toast for `notification:new` and refreshes the
unread counter.

---

## 10. Kanban boards

Boards use normal tables (`BoardColumn`, `BoardCard`), not Yjs.

### Ordering with fractional positions — `packages/shared/src/position.ts`
```ts
export function positionBetween(before, after): number {
  if (before == null && after == null) return POSITION_STEP;
  if (before == null) return after! - POSITION_STEP;
  if (after == null) return before + POSITION_STEP;
  return (before + after) / 2;
}
```
Moving a card between cards at positions 1024 and 2048 gives it 1536 — only **one row** is
updated. If gaps become tiny, `positionForInsert()` reports `needsRebalance` and the server
renumbers the column (`renormalise()` in `boards.routes.ts`). The same helper orders documents in
the sidebar tree.

### Moving a card — `PATCH /board/cards/:cardId`
Checks the target column belongs to **the same board** (prevents moving cards into another
board by guessing ids), computes the position, saves, then emits `board:changed`.

### Website — `components/kanban/kanban-board.tsx`
`moveCard()` uses an **optimistic update**: it changes the TanStack Query cache immediately (so the
card moves instantly), sends the PATCH, and rolls back if it fails. Other users receive
`board:changed` and refetch.

---

## 11. Whiteboard

`components/whiteboard/whiteboard.tsx` → `WhiteboardView`
- Shapes live in a Yjs map: `doc.getMap('shapes')` — each shape is its own `Y.Map` with fields like
  `type`, `x`, `y`, `w`, `h`, `points`, `color`, `text`. Because each shape is separate, two people
  moving different shapes never conflict.
- All local edits use `doc.transact(fn, LOCAL)`, and a `Y.UndoManager` tracks only `LOCAL` changes,
  so undo only undoes **your** actions.
- Pen strokes are written at most once per animation frame (`requestAnimationFrame`) to avoid
  flooding the network.
- Remote mouse pointers come from the awareness field `pointer`.
- The server uses the field name `shapes` too (`WHITEBOARD_FIELD` in `content.ts`) for search text
  and version restore.

---

## 12. File uploads

`modules/files/files.routes.ts` + `lib/storage.ts`
1. `multer` keeps the file in memory with a size limit (`UPLOAD_MAX_BYTES`, default 10 MB) and
   rejects types not in `ALLOWED_MIME_TYPES` (SVG and HTML are intentionally not allowed).
2. `contentMatchesType()` checks the **first bytes** of the file (e.g. PNG files start with
   `89 50 4E 47 …`). A renamed program pretending to be `cat.png` is rejected with 415.
3. `sanitizeFilename()` cleans the name; the stored key is random (`<workspaceId>/<uuid>`).
4. Downloads (`GET /files/:fid/content`) check permissions, then stream the file with
   `X-Content-Type-Options: nosniff`, a sandboxing `Content-Security-Policy`, and
   `Content-Disposition`.
5. `storage` is either `LocalStorage` (disk) or `S3Storage`, chosen by `STORAGE_DRIVER`.

---

## 13. Search

`GET /workspaces/:wid/search` in `documents.routes.ts` uses PostgreSQL full-text search
(`to_tsvector` / `plainto_tsquery`) on title + `searchText`, plus `ILIKE` for partial title matches.
It uses Prisma's `$queryRaw` with a template string, which sends values as **parameters**
(safe from SQL injection). `%` and `_` in the search text are escaped. Results are then filtered
with `computeDocRole()` so you only see documents you can open. The website's `SearchDialog`
(`components/shell/search-dialog.tsx`) highlights matches without using `innerHTML`.

---

## 14. Tests worth reading

| File | Good example of |
|---|---|
| `apps/api/test/helpers.ts` | Starting a real server on a random port, creating users, connecting sockets |
| `apps/api/test/collab.test.ts` | Using the real `SocketIOProvider` to test convergence, viewer rejection, offline recovery, restart persistence |
| `apps/api/test/distributed.test.ts` | Spawning **two** server processes, then `SIGKILL`-ing one mid-edit |
| `apps/api/test/workspaces-documents.test.ts` | "Mallory" (an outsider) getting 404 on every endpoint |
| `e2e/collaboration.spec.ts` | Two Playwright browser contexts = two real users |
