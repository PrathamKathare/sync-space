import { randomUUID } from 'node:crypto';
import type { Socket } from 'socket.io';
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { SOCKET_ROOMS, type DocumentType } from '@syncspace/shared';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { docsLoaded, yjsFlushDuration, yjsRejected, yjsUpdates } from '../../lib/metrics.js';
import { prisma } from '../../lib/prisma.js';
import { redisPub, redisSub } from '../../lib/redis.js';
import { createVersion } from '../../modules/versions/versions.service.js';
import { getIO } from '../emitter.js';
import { appendUpdate, compact, loadState, updateSearchText } from './persistence.js';

/** Unique id of this API process; used to ignore our own Redis fan-out messages. */
export const INSTANCE_ID = randomUUID();
const CHANNEL = 'syncspace:yjs:update';
const UNLOAD_DELAY_MS = 15_000;
const SEARCH_TEXT_INTERVAL_MS = 15_000;

/** Update origins. Anything else (a Socket) means "from a local client". */
const REMOTE = Symbol('remote-instance');
/** Initial state loaded from PostgreSQL (must not be re-persisted). */
const LOADED = Symbol('loaded');
export const SERVER_ORIGIN = Symbol('server');

export function encodeUpdateMessage(update: Uint8Array): Uint8Array {
  const enc = encoding.createEncoder();
  syncProtocol.writeUpdate(enc, update);
  return encoding.toUint8Array(enc);
}

export function encodeSyncStep1(doc: Y.Doc): Uint8Array {
  const enc = encoding.createEncoder();
  syncProtocol.writeSyncStep1(enc, doc);
  return encoding.toUint8Array(enc);
}

export class SharedDoc {
  readonly doc = new Y.Doc({ gc: true });
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  /** socket.id (or server holder id) → awareness client IDs that connection controls. */
  readonly holders = new Map<string, Set<number>>();
  private pending: Uint8Array[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;
  private updatesSinceCompact = 0;
  private lastSearchTextAt = 0;
  private changedSinceVersion = false;
  private lastVersionAt: number | null = null;
  unloadTimer: NodeJS.Timeout | null = null;
  destroyed = false;
  private readonly loadedAt = Date.now();

  constructor(
    readonly id: string,
    readonly type: DocumentType,
    readonly workspaceId: string,
  ) {
    // The server must not appear as a collaborator.
    this.awareness.setLocalState(null);
    this.doc.on('update', this.onUpdate);
    this.awareness.on('update', this.onAwarenessUpdate);
  }

  get room(): string {
    return SOCKET_ROOMS.doc(this.id);
  }

  private onUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === LOADED) return; // state that came from the database
    if (origin === REMOTE) {
      // Already broadcast to clients by the instance that received it. We still persist it: if that
      // instance crashes before its flush, this copy keeps the update durable (duplicates are
      // harmless — Yjs updates are idempotent — and compaction folds them away).
      this.enqueue(update);
      return;
    }
    yjsUpdates.inc({ source: origin === SERVER_ORIGIN ? 'server' : 'client' });
    const io = getIO();
    const payload = encodeUpdateMessage(update);
    if (io) {
      const target = io.to(this.room);
      // Socket origin: everyone else in the room (all instances via the Redis adapter).
      const isSocket = typeof origin === 'object' && origin !== null && 'id' in origin;
      (isSocket ? target.except((origin as Socket).id) : target).emit('yjs:sync', {
        docId: this.id,
        payload,
      });
    }
    if (redisPub) {
      redisPub
        .publish(
          CHANNEL,
          JSON.stringify({ i: INSTANCE_ID, d: this.id, u: Buffer.from(update).toString('base64') }),
        )
        .catch((err: unknown) => logger.warn({ err }, 'yjs fan-out publish failed'));
    }
    this.changedSinceVersion = true;
    this.enqueue(update);
  };

  private onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ): void => {
    const changed = added.concat(updated, removed);
    const socket =
      typeof origin === 'object' && origin !== null && 'id' in origin ? (origin as Socket) : null;
    if (socket) {
      const owned = this.holders.get(socket.id);
      if (owned) {
        added.forEach((c) => owned.add(c));
        removed.forEach((c) => owned.delete(c));
      }
    }
    const io = getIO();
    if (!io || changed.length === 0) return;
    const payload = awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed);
    const target = io.to(this.room);
    (socket ? target.except(socket.id) : target).emit('yjs:awareness', { docId: this.id, payload });
  };

  applyRemote(update: Uint8Array): void {
    Y.applyUpdate(this.doc, update, REMOTE);
  }

  // ---------- persistence ----------
  private enqueue(update: Uint8Array): void {
    this.pending.push(update);
    if (!this.flushTimer) this.flushTimer = setTimeout(() => void this.flush(), env.YJS_FLUSH_INTERVAL_MS);
  }

  /** Persist buffered updates as one merged row. On failure the updates are kept and retried. */
  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.flushing) await this.flushing;
    if (this.pending.length === 0 || this.destroyed) return;
    const batch = this.pending;
    this.pending = [];
    const end = yjsFlushDuration.startTimer();
    this.flushing = (async () => {
      try {
        await appendUpdate(this.id, batch.length === 1 ? batch[0]! : Y.mergeUpdates(batch));
        this.updatesSinceCompact++;
      } catch (err) {
        logger.error({ err, docId: this.id }, 'yjs flush failed; will retry');
        this.pending = batch.concat(this.pending);
        if (!this.flushTimer && !this.destroyed) this.flushTimer = setTimeout(() => void this.flush(), 2000);
        return;
      } finally {
        end();
      }
      if (this.updatesSinceCompact >= env.YJS_COMPACT_THRESHOLD) {
        this.updatesSinceCompact = 0;
        await compact(this.id).catch((err: unknown) =>
          logger.warn({ err, docId: this.id }, 'compaction failed'),
        );
      }
      if (Date.now() - this.lastSearchTextAt > SEARCH_TEXT_INTERVAL_MS) {
        this.lastSearchTextAt = Date.now();
        await updateSearchText(this.id, this.doc, this.type);
      }
      await this.maybeAutoVersion();
    })();
    try {
      await this.flushing;
    } finally {
      this.flushing = null;
    }
  }

  /** Periodic AUTO versions while a document is being actively edited. */
  private async maybeAutoVersion(force = false): Promise<void> {
    if (!this.changedSinceVersion || this.type === 'BOARD') return;
    if (this.lastVersionAt === null) {
      const last = await prisma.documentVersion.findFirst({
        where: { documentId: this.id },
        orderBy: { number: 'desc' },
        select: { createdAt: true },
      });
      // No versions yet: the interval counts from when this editing session started.
      this.lastVersionAt = last?.createdAt.getTime() ?? this.loadedAt;
    }
    if (!force && Date.now() - this.lastVersionAt < env.AUTO_VERSION_INTERVAL_MS) return;
    try {
      const meta = await prisma.document.findUnique({ where: { id: this.id }, select: { title: true } });
      if (!meta) return;
      await createVersion({
        documentId: this.id,
        state: Y.encodeStateAsUpdate(this.doc),
        title: meta.title,
        reason: 'AUTO',
      });
      this.lastVersionAt = Date.now();
      this.changedSinceVersion = false;
    } catch (err) {
      logger.warn({ err, docId: this.id }, 'auto version failed');
    }
  }

  /** Final persistence before unloading. */
  async close(): Promise<void> {
    await this.flush();
    if (this.destroyed) return;
    await compact(this.id).catch((err: unknown) => logger.warn({ err, docId: this.id }, 'compaction failed'));
    await updateSearchText(this.id, this.doc, this.type);
    // Make sure a session that ends shortly after edits still leaves a restorable checkpoint.
    if (
      this.changedSinceVersion &&
      (this.lastVersionAt === null || Date.now() - (this.lastVersionAt ?? 0) > 60_000)
    ) {
      await this.maybeAutoVersion(true);
    }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.unloadTimer) clearTimeout(this.unloadTimer);
    this.doc.off('update', this.onUpdate);
    this.awareness.off('update', this.onAwarenessUpdate);
    this.awareness.destroy();
    this.doc.destroy();
  }
}

/**
 * Per-instance registry of live documents. Documents are loaded on first join, ref-counted by
 * holder (socket id or server task), and unloaded (flushed + compacted) after the last holder leaves.
 */
class CollabManager {
  private docs = new Map<string, SharedDoc>();
  private loading = new Map<string, Promise<SharedDoc>>();
  /** Remote updates that arrived while a doc was loading. */
  private buffered = new Map<string, Uint8Array[]>();
  private started = false;

  async start(): Promise<void> {
    if (this.started || !redisSub) return;
    this.started = true;
    await redisSub.subscribe(CHANNEL);
    redisSub.on('message', (channel: string, message: string) => {
      if (channel !== CHANNEL) return;
      try {
        const { i, d, u } = JSON.parse(message) as { i: string; d: string; u: string };
        if (i === INSTANCE_ID) return;
        const update = new Uint8Array(Buffer.from(u, 'base64'));
        const shared = this.docs.get(d);
        if (shared) shared.applyRemote(update);
        else this.buffered.get(d)?.push(update);
      } catch (err) {
        logger.warn({ err }, 'bad yjs fan-out message');
      }
    });
  }

  get(docId: string): SharedDoc | undefined {
    return this.docs.get(docId);
  }

  get size(): number {
    return this.docs.size;
  }

  async acquire(docId: string, holderId: string): Promise<SharedDoc> {
    const shared = this.docs.get(docId) ?? (await this.load(docId));
    if (shared.unloadTimer) {
      clearTimeout(shared.unloadTimer);
      shared.unloadTimer = null;
    }
    if (!shared.holders.has(holderId)) shared.holders.set(holderId, new Set());
    return shared;
  }

  private load(docId: string): Promise<SharedDoc> {
    const inflight = this.loading.get(docId);
    if (inflight) return inflight;
    const p = (async () => {
      this.buffered.set(docId, []);
      try {
        const meta = await prisma.document.findUniqueOrThrow({
          where: { id: docId },
          select: { type: true, workspaceId: true },
        });
        const shared = new SharedDoc(docId, meta.type, meta.workspaceId);
        const state = await loadState(docId);
        if (state) Y.applyUpdate(shared.doc, state, LOADED);
        for (const u of this.buffered.get(docId) ?? []) shared.applyRemote(u);
        this.docs.set(docId, shared);
        docsLoaded.set(this.docs.size);
        return shared;
      } finally {
        this.buffered.delete(docId);
        this.loading.delete(docId);
      }
    })();
    this.loading.set(docId, p);
    return p;
  }

  /** Removes a holder; when none remain, unloads after a grace period (re-joins cancel it). */
  release(docId: string, holderId: string): void {
    const shared = this.docs.get(docId);
    if (!shared) return;
    const owned = shared.holders.get(holderId);
    shared.holders.delete(holderId);
    if (owned && owned.size > 0) {
      awarenessProtocol.removeAwarenessStates(shared.awareness, [...owned], null);
    }
    if (shared.holders.size === 0 && !shared.unloadTimer) {
      shared.unloadTimer = setTimeout(() => void this.unload(docId), UNLOAD_DELAY_MS);
      shared.unloadTimer.unref?.();
    }
  }

  private async unload(docId: string): Promise<void> {
    const shared = this.docs.get(docId);
    if (!shared || shared.holders.size > 0) return;
    this.docs.delete(docId);
    docsLoaded.set(this.docs.size);
    try {
      await shared.close();
    } catch (err) {
      logger.error({ err, docId }, 'failed to close document');
    } finally {
      shared.destroy();
    }
  }

  /** Run a server-side operation on a live doc (e.g. version restore). Changes sync to all clients. */
  async withDoc<T>(docId: string, fn: (shared: SharedDoc) => Promise<T> | T): Promise<T> {
    const holder = `server:${randomUUID()}`;
    const shared = await this.acquire(docId, holder);
    try {
      const result = await fn(shared);
      await shared.flush();
      return result;
    } finally {
      this.release(docId, holder);
    }
  }

  /** Drop a doc from memory without persisting (it has been permanently deleted). */
  evict(docId: string): void {
    const shared = this.docs.get(docId);
    if (!shared) return;
    this.docs.delete(docId);
    docsLoaded.set(this.docs.size);
    shared.destroy();
    getIO()?.in(shared.room).socketsLeave(shared.room);
  }

  /** Graceful shutdown: persist everything. */
  async closeAll(): Promise<void> {
    const all = [...this.docs.keys()];
    await Promise.allSettled(
      all.map(async (id) => {
        const shared = this.docs.get(id);
        if (!shared) return;
        this.docs.delete(id);
        try {
          await shared.close();
        } finally {
          shared.destroy();
        }
      }),
    );
    docsLoaded.set(0);
  }

  // ---------- protocol handlers (called by the socket layer) ----------

  /**
   * Handle a y-protocols sync message from a client. Read-only roles may only send SyncStep1
   * (a request for state); SyncStep2/Update from them are dropped.
   */
  handleSync(shared: SharedDoc, socket: Socket, payload: Uint8Array, canWrite: boolean): void {
    const peek = decoding.createDecoder(payload);
    const messageType = decoding.readVarUint(peek);
    if (messageType !== syncProtocol.messageYjsSyncStep1 && !canWrite) {
      yjsRejected.inc();
      return;
    }
    const decoder = decoding.createDecoder(payload);
    const encoder = encoding.createEncoder();
    syncProtocol.readSyncMessage(decoder, encoder, shared.doc, socket);
    if (encoding.length(encoder) > 0) {
      socket.emit('yjs:sync', { docId: shared.id, payload: encoding.toUint8Array(encoder) });
    }
  }

  handleAwareness(shared: SharedDoc, socket: Socket, payload: Uint8Array): void {
    awarenessProtocol.applyAwarenessUpdate(shared.awareness, payload, socket);
  }

  /** Initial handshake after a successful join. */
  greet(shared: SharedDoc, socket: Socket): void {
    socket.emit('yjs:sync', { docId: shared.id, payload: encodeSyncStep1(shared.doc) });
    const states = [...shared.awareness.getStates().keys()];
    if (states.length > 0) {
      socket.emit('yjs:awareness', {
        docId: shared.id,
        payload: awarenessProtocol.encodeAwarenessUpdate(shared.awareness, states),
      });
    }
    // Peers on other instances re-announce themselves so the newcomer sees every cursor.
    socket.to(shared.room).emit('yjs:awareness-query', { docId: shared.id });
  }
}

export const collab = new CollabManager();
