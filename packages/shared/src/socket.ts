import type { DocRole } from './enums.js';
import type { NotificationDTO } from './types.js';

/** Presence entry (one per user; multiple tabs are collapsed server side). */
export interface PresenceUser {
  userId: string;
  name: string;
  color: string;
  avatarUrl: string | null;
  /** Number of open tabs/connections for this user in the scope. */
  connections: number;
  lastActiveAt: string;
}

export type Ack<T = object> = (res: ({ ok: true } & T) | { ok: false; error: string }) => void;

export interface ClientToServerEvents {
  'workspace:join': (p: { workspaceId: string }, ack: Ack) => void;
  'workspace:leave': (p: { workspaceId: string }) => void;
  'doc:join': (p: { docId: string }, ack: Ack<{ role: DocRole }>) => void;
  'doc:leave': (p: { docId: string }) => void;
  'yjs:sync': (p: { docId: string; payload: Uint8Array }) => void;
  'yjs:awareness': (p: { docId: string; payload: Uint8Array }) => void;
  'presence:heartbeat': () => void;
}

export interface TreeChangedEvent {
  workspaceId: string;
  documentId: string;
  action: 'created' | 'updated' | 'moved' | 'deleted' | 'restored' | 'purged';
}

export interface ServerToClientEvents {
  'yjs:sync': (p: { docId: string; payload: Uint8Array }) => void;
  'yjs:awareness': (p: { docId: string; payload: Uint8Array }) => void;
  'yjs:awareness-query': (p: { docId: string }) => void;
  'presence:doc': (p: { docId: string; users: PresenceUser[] }) => void;
  'presence:workspace': (p: { workspaceId: string; users: PresenceUser[] }) => void;
  'notification:new': (n: NotificationDTO) => void;
  'comment:changed': (p: { docId: string; commentId: string; action: string }) => void;
  'board:changed': (p: { docId: string; action: string; entityId?: string; actorId: string }) => void;
  'tree:changed': (p: TreeChangedEvent) => void;
  'document:changed': (p: { docId: string; title?: string; icon?: string | null }) => void;
  /** Permissions changed: the client must re-join (which re-checks access) or show 'no access'. */
  'doc:access-changed': (p: { docId: string }) => void;
  'version:restored': (p: { docId: string; versionNumber: number; actorId: string }) => void;
  'workspace:changed': (p: { workspaceId: string; action: string }) => void;
}

export const SOCKET_ROOMS = {
  user: (id: string) => `user:${id}`,
  workspace: (id: string) => `ws:${id}`,
  doc: (id: string) => `doc:${id}`,
} as const;

/** Client heartbeat interval; server considers presence stale after PRESENCE_TTL_MS. */
export const PRESENCE_HEARTBEAT_MS = 15_000;
export const PRESENCE_TTL_MS = 45_000;
