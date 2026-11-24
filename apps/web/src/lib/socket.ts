'use client';
import { io, type Socket } from 'socket.io-client';
import {
  PRESENCE_HEARTBEAT_MS,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@syncspace/shared';
import { getAccessToken, refreshSession } from './api';

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** Empty = same origin (e.g. behind a reverse proxy that routes /socket.io to the API). */
const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL ?? '';

let socket: AppSocket | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;

/**
 * One multiplexed Socket.IO connection per tab. The auth callback runs on every (re)connect, so a
 * refreshed access token is picked up automatically; an `unauthorized` handshake error triggers a
 * refresh and a reconnect.
 */
export function getSocket(): AppSocket {
  if (socket) return socket;
  const s: AppSocket = io(SOCKET_URL || window.location.origin, {
    transports: ['websocket'],
    autoConnect: true,
    reconnection: true,
    reconnectionDelay: 500,
    reconnectionDelayMax: 8000,
    auth: (cb) => cb({ token: getAccessToken() }),
  });
  let refreshingAuth = false;
  s.on('connect_error', async (err) => {
    if (err.message !== 'unauthorized' || refreshingAuth) return;
    refreshingAuth = true;
    const ok = await refreshSession();
    refreshingAuth = false;
    if (ok && !s.connected) s.connect();
  });
  heartbeat = setInterval(() => {
    if (s.connected) s.emit('presence:heartbeat');
  }, PRESENCE_HEARTBEAT_MS);
  socket = s;
  return s;
}

export function disconnectSocket(): void {
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  socket?.disconnect();
  socket = null;
}
