import type { Server } from 'socket.io';
import { SOCKET_ROOMS, type ServerToClientEvents } from '@syncspace/shared';

/**
 * Decouples HTTP modules from the Socket.IO server. With the Redis adapter configured, every emit
 * here reaches sockets on all API instances.
 */
type IO = Server<Record<string, never>, ServerToClientEvents>;
let io: IO | null = null;

export function setIO(server: unknown): void {
  io = server as IO;
}

export function getIO(): IO | null {
  return io;
}

type Args<E extends keyof ServerToClientEvents> = Parameters<ServerToClientEvents[E]>;
type LooseEmitter = { emit: (event: string, ...args: unknown[]) => boolean };

function emitToRoom(room: string, event: string, args: unknown[]): void {
  if (!io) return;
  (io.to(room) as unknown as LooseEmitter).emit(event, ...args);
}

export function emitToUser<E extends keyof ServerToClientEvents>(
  userId: string,
  event: E,
  ...args: Args<E>
): void {
  emitToRoom(SOCKET_ROOMS.user(userId), event, args);
}

export function emitToDoc<E extends keyof ServerToClientEvents>(
  docId: string,
  event: E,
  ...args: Args<E>
): void {
  emitToRoom(SOCKET_ROOMS.doc(docId), event, args);
}

export function emitToWorkspace<E extends keyof ServerToClientEvents>(
  workspaceId: string,
  event: E,
  ...args: Args<E>
): void {
  emitToRoom(SOCKET_ROOMS.workspace(workspaceId), event, args);
}

/** Force all of a user's sockets (on every instance) out of a room, e.g. after access revocation. */
export function removeUserFromRoom(userId: string, room: string): void {
  io?.in(SOCKET_ROOMS.user(userId)).socketsLeave(room);
}
