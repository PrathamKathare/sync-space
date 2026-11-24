import type { Server as HttpServer } from 'node:http';
import { createAdapter } from '@socket.io/redis-adapter';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import {
  hasDocRole,
  SOCKET_ROOMS,
  type ClientToServerEvents,
  type DocRole,
  type ServerToClientEvents,
} from '@syncspace/shared';
import { allowedOrigins } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { socketConnections } from '../lib/metrics.js';
import { prisma } from '../lib/prisma.js';
import { redisPub, redisSub } from '../lib/redis.js';
import { verifyAccessToken } from '../lib/tokens.js';
import { getDocAccess } from '../modules/documents/access.js';
import { getMembershipRole } from '../modules/workspaces/access.js';
import { setIO } from './emitter.js';
import { listPresence, presenceSignature, removePresence, setPresence } from './presence.js';
import { collab } from './yjs/manager.js';

interface SocketUser {
  id: string;
  name: string;
  color: string;
  avatarUrl: string | null;
}

interface SocketData {
  user: SocketUser;
  /** docId → cached effective role + when it was checked. */
  docs: Map<string, { role: DocRole; checkedAt: number }>;
  workspaces: Set<string>;
  /** Simple per-socket message rate window. */
  rate: { windowStart: number; count: number };
}

export type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
export type AppServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

const ROLE_RECHECK_MS = 60_000;
const MAX_MESSAGES_PER_SECOND = 400;
const docPayload = z.object({ docId: z.uuid() });
const wsPayload = z.object({ workspaceId: z.uuid() });
const binaryPayload = z.object({ docId: z.uuid(), payload: z.instanceof(Uint8Array) });

const docScope = (id: string) => `doc:${id}`;
const wsScope = (id: string) => `ws:${id}`;

export function createSocketServer(http: HttpServer): AppServer {
  const io: AppServer = new Server(http, {
    cors: { origin: allowedOrigins, credentials: true },
    maxHttpBufferSize: 5 * 1024 * 1024,
    pingInterval: 20_000,
    pingTimeout: 20_000,
    connectionStateRecovery: undefined,
  });

  if (redisPub && redisSub) {
    // Duplicate connections: the adapter needs its own pub/sub pair separate from Yjs fan-out.
    io.adapter(createAdapter(redisPub.duplicate(), redisSub.duplicate(), { key: 'syncspace:sio' }));
    logger.info('socket.io redis adapter enabled');
  }
  setIO(io);
  void collab.start();

  // ---------- Authentication ----------
  io.use(async (socket, next) => {
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    const claims = typeof token === 'string' ? verifyAccessToken(token) : null;
    if (!claims) return next(new Error('unauthorized'));
    const user = await prisma.user
      .findUnique({
        where: { id: claims.sub },
        select: { id: true, name: true, color: true, avatarUrl: true },
      })
      .catch(() => null);
    if (!user) return next(new Error('unauthorized'));
    socket.data.user = user;
    socket.data.docs = new Map();
    socket.data.workspaces = new Set();
    socket.data.rate = { windowStart: Date.now(), count: 0 };
    next();
  });

  io.on('connection', (socket: AppSocket) => {
    const user = socket.data.user;
    socketConnections.inc();
    void socket.join(SOCKET_ROOMS.user(user.id));
    void prisma.user
      .update({ where: { id: user.id }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined);

    /** Returns false (and drops the message) when a client floods the server. */
    const allow = (): boolean => {
      const r = socket.data.rate;
      const now = Date.now();
      if (now - r.windowStart > 1000) {
        r.windowStart = now;
        r.count = 0;
      }
      r.count++;
      if (r.count > MAX_MESSAGES_PER_SECOND * 3) {
        logger.warn({ userId: user.id }, 'socket flood, disconnecting');
        socket.disconnect(true);
        return false;
      }
      return r.count <= MAX_MESSAGES_PER_SECOND;
    };

    const presenceEntry = { userId: user.id, name: user.name, color: user.color, avatarUrl: user.avatarUrl };

    const broadcastDocPresence = async (docId: string) => {
      io.to(SOCKET_ROOMS.doc(docId)).emit('presence:doc', {
        docId,
        users: await listPresence(docScope(docId)),
      });
    };
    const broadcastWorkspacePresence = async (workspaceId: string) => {
      io.to(SOCKET_ROOMS.workspace(workspaceId)).emit('presence:workspace', {
        workspaceId,
        users: await listPresence(wsScope(workspaceId)),
      });
    };

    /** Background re-authorization so revoked users lose write access even on a long-lived socket. */
    const recheckRole = (docId: string) => {
      const entry = socket.data.docs.get(docId);
      if (!entry || Date.now() - entry.checkedAt < ROLE_RECHECK_MS) return;
      entry.checkedAt = Date.now();
      void getDocAccess(docId, user.id).then((access) => {
        if (!access) {
          void leaveDoc(docId);
          socket.emit('doc:access-changed', { docId });
        } else {
          entry.role = access.role;
        }
      });
    };

    const leaveDoc = async (docId: string) => {
      if (!socket.data.docs.has(docId)) return;
      socket.data.docs.delete(docId);
      await socket.leave(SOCKET_ROOMS.doc(docId));
      collab.release(docId, socket.id);
      await removePresence(docScope(docId), socket.id);
      await broadcastDocPresence(docId);
    };

    const leaveWorkspace = async (workspaceId: string) => {
      if (!socket.data.workspaces.delete(workspaceId)) return;
      await socket.leave(SOCKET_ROOMS.workspace(workspaceId));
      await removePresence(wsScope(workspaceId), socket.id);
      await broadcastWorkspacePresence(workspaceId);
    };

    // ---------- Workspace rooms ----------
    socket.on('workspace:join', async (raw, ack) => {
      if (typeof ack !== 'function') return;
      const p = wsPayload.safeParse(raw);
      if (!p.success) return ack({ ok: false, error: 'invalid payload' });
      const role = await getMembershipRole(p.data.workspaceId, user.id);
      if (!role) return ack({ ok: false, error: 'not found' });
      socket.data.workspaces.add(p.data.workspaceId);
      await socket.join(SOCKET_ROOMS.workspace(p.data.workspaceId));
      await setPresence(wsScope(p.data.workspaceId), socket.id, presenceEntry);
      ack({ ok: true });
      await broadcastWorkspacePresence(p.data.workspaceId);
    });

    socket.on('workspace:leave', (raw) => {
      const p = wsPayload.safeParse(raw);
      if (p.success) void leaveWorkspace(p.data.workspaceId);
    });

    // ---------- Document rooms ----------
    socket.on('doc:join', async (raw, ack) => {
      if (typeof ack !== 'function') return;
      const p = docPayload.safeParse(raw);
      if (!p.success) return ack({ ok: false, error: 'invalid payload' });
      const { docId } = p.data;
      try {
        const access = await getDocAccess(docId, user.id);
        if (!access) {
          await leaveDoc(docId);
          return ack({ ok: false, error: 'not found' });
        }
        const room = SOCKET_ROOMS.doc(docId);
        socket.data.docs.set(docId, { role: access.role, checkedAt: Date.now() });
        if (access.doc.type !== 'BOARD') {
          const shared = await collab.acquire(docId, socket.id);
          // The socket might have disconnected while the document was loading.
          if (socket.disconnected) {
            collab.release(docId, socket.id);
            return;
          }
          await socket.join(room);
          ack({ ok: true, role: access.role });
          collab.greet(shared, socket);
        } else {
          await socket.join(room);
          ack({ ok: true, role: access.role });
        }
        await setPresence(docScope(docId), socket.id, presenceEntry);
        await broadcastDocPresence(docId);
      } catch (err) {
        logger.error({ err, docId }, 'doc:join failed');
        ack({ ok: false, error: 'internal error' });
      }
    });

    socket.on('doc:leave', (raw) => {
      const p = docPayload.safeParse(raw);
      if (p.success) void leaveDoc(p.data.docId);
    });

    const joinedDoc = (docId: string) => {
      const entry = socket.data.docs.get(docId);
      // The room check catches server-forced removals (socketsLeave) from any instance.
      if (!entry || !socket.rooms.has(SOCKET_ROOMS.doc(docId))) return null;
      const shared = collab.get(docId);
      return shared ? { entry, shared } : null;
    };

    socket.on('yjs:sync', (raw) => {
      if (!allow()) return;
      const p = binaryPayload.safeParse(raw);
      if (!p.success) return;
      const joined = joinedDoc(p.data.docId);
      if (!joined) return;
      recheckRole(p.data.docId);
      try {
        collab.handleSync(joined.shared, socket, p.data.payload, hasDocRole(joined.entry.role, 'EDITOR'));
      } catch (err) {
        logger.warn({ err, docId: p.data.docId }, 'invalid yjs sync message');
      }
    });

    socket.on('yjs:awareness', (raw) => {
      if (!allow()) return;
      const p = binaryPayload.safeParse(raw);
      if (!p.success) return;
      const joined = joinedDoc(p.data.docId);
      if (!joined) return;
      try {
        collab.handleAwareness(joined.shared, socket, p.data.payload);
      } catch (err) {
        logger.warn({ err, docId: p.data.docId }, 'invalid awareness message');
      }
    });

    socket.on('presence:heartbeat', () => {
      if (!allow()) return;
      for (const docId of socket.data.docs.keys())
        void setPresence(docScope(docId), socket.id, presenceEntry);
      for (const wid of socket.data.workspaces) void setPresence(wsScope(wid), socket.id, presenceEntry);
    });

    socket.on('disconnect', () => {
      socketConnections.dec();
      void prisma.user
        .update({ where: { id: user.id }, data: { lastSeenAt: new Date() } })
        .catch(() => undefined);
      for (const docId of [...socket.data.docs.keys()]) {
        socket.data.docs.delete(docId);
        collab.release(docId, socket.id);
        void removePresence(docScope(docId), socket.id).then(() => broadcastDocPresence(docId));
      }
      for (const wid of [...socket.data.workspaces]) {
        socket.data.workspaces.delete(wid);
        void removePresence(wsScope(wid), socket.id).then(() => broadcastWorkspacePresence(wid));
      }
    });
  });

  // Periodic sweep: re-publish presence for scopes this instance serves when it changed
  // (e.g. a peer on a crashed instance expired).
  const lastSig = new Map<string, string>();
  const sweep = setInterval(async () => {
    const scopes = new Set<string>();
    for (const [, s] of io.of('/').sockets) {
      const sock = s as AppSocket;
      sock.data.docs?.forEach((_v, id) => scopes.add(docScope(id)));
      sock.data.workspaces?.forEach((id) => scopes.add(wsScope(id)));
    }
    for (const scope of scopes) {
      const users = await listPresence(scope);
      const sig = presenceSignature(users);
      if (lastSig.get(scope) === sig) continue;
      lastSig.set(scope, sig);
      const [kind, id] = scope.split(':') as ['doc' | 'ws', string];
      if (kind === 'doc') io.to(SOCKET_ROOMS.doc(id)).emit('presence:doc', { docId: id, users });
      else io.to(SOCKET_ROOMS.workspace(id)).emit('presence:workspace', { workspaceId: id, users });
    }
    for (const key of lastSig.keys()) if (!scopes.has(key)) lastSig.delete(key);
  }, 20_000);
  sweep.unref();
  io.engine.on('close', () => clearInterval(sweep));

  return io;
}
