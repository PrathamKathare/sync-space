import type * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { Observable } from 'lib0/observable';
import type { Socket } from 'socket.io-client';
import type { ClientToServerEvents, DocRole, ServerToClientEvents } from '@syncspace/shared';

export type CollabSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
export type ProviderStatus = 'connecting' | 'connected' | 'disconnected' | 'denied';

type Events = {
  status: (s: { status: ProviderStatus }) => void;
  synced: (s: { synced: boolean }) => void;
  role: (r: { role: DocRole | null }) => void;
};

/**
 * Yjs provider over an existing (shared, multiplexed) Socket.IO connection.
 *
 * Protocol (y-protocols/sync), per document:
 *   1. on (re)connect: `doc:join` (server authorizes) → send SyncStep1 (our state vector)
 *   2. server answers with SyncStep2 (what we are missing) and sends its own SyncStep1; we answer
 *      with SyncStep2 containing anything the server lacks (e.g. edits made while offline)
 *   3. afterwards every local transaction is sent as an Update message
 * Awareness (cursors, selections, user info) is relayed by the server, and re-announced when the
 * server asks (`yjs:awareness-query`, sent when someone joins).
 */
export class SocketIOProvider extends Observable<keyof Events> {
  readonly awareness: awarenessProtocol.Awareness;
  status: ProviderStatus = 'connecting';
  synced = false;
  role: DocRole | null = null;
  private destroyed = false;
  private joinSeq = 0;

  constructor(
    readonly socket: CollabSocket,
    readonly docId: string,
    readonly doc: Y.Doc,
    opts: { awareness?: awarenessProtocol.Awareness } = {},
  ) {
    super();
    this.awareness = opts.awareness ?? new awarenessProtocol.Awareness(doc);
    doc.on('update', this.onDocUpdate);
    this.awareness.on('update', this.onAwarenessUpdate);
    socket.on('connect', this.onConnect);
    socket.on('disconnect', this.onDisconnect);
    socket.on('yjs:sync', this.onSync);
    socket.on('yjs:awareness', this.onAwareness);
    socket.on('yjs:awareness-query', this.onAwarenessQuery);
    socket.on('doc:access-changed', this.onAccessChanged);
    if (socket.connected) this.join();
  }

  private setStatus(status: ProviderStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.emit('status', [{ status }]);
  }

  private setSynced(synced: boolean): void {
    if (this.synced === synced) return;
    this.synced = synced;
    this.emit('synced', [{ synced }]);
  }

  private join(): void {
    if (this.destroyed) return;
    const seq = ++this.joinSeq;
    this.setStatus('connecting');
    this.socket.emit('doc:join', { docId: this.docId }, (res) => {
      if (this.destroyed || seq !== this.joinSeq) return;
      if (!res.ok) {
        this.role = null;
        this.emit('role', [{ role: null }]);
        this.setStatus('denied');
        return;
      }
      this.role = res.role;
      this.emit('role', [{ role: res.role }]);
      this.setStatus('connected');
      const enc = encoding.createEncoder();
      syncProtocol.writeSyncStep1(enc, this.doc);
      this.send(encoding.toUint8Array(enc));
      if (this.awareness.getLocalState() !== null) {
        this.socket.emit('yjs:awareness', {
          docId: this.docId,
          payload: awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
        });
      }
    });
  }

  private send(payload: Uint8Array): void {
    if (this.socket.connected && this.status === 'connected') {
      this.socket.emit('yjs:sync', { docId: this.docId, payload });
    }
  }

  private onConnect = (): void => this.join();

  private onDisconnect = (): void => {
    this.setStatus('disconnected');
    this.setSynced(false);
    // Others' cursors are unknown while offline.
    const others = [...this.awareness.getStates().keys()].filter((c) => c !== this.doc.clientID);
    awarenessProtocol.removeAwarenessStates(this.awareness, others, this);
  };

  private onAccessChanged = ({ docId }: { docId: string }): void => {
    if (docId === this.docId && this.socket.connected) this.join();
  };

  private onSync = ({ docId, payload }: { docId: string; payload: Uint8Array | ArrayBuffer }): void => {
    if (docId !== this.docId || this.destroyed) return;
    const data = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
    const decoder = decoding.createDecoder(data);
    const encoder = encoding.createEncoder();
    const type = syncProtocol.readSyncMessage(decoder, encoder, this.doc, this);
    if (encoding.length(encoder) > 0) this.send(encoding.toUint8Array(encoder));
    if (type === syncProtocol.messageYjsSyncStep2) this.setSynced(true);
  };

  private onAwareness = ({ docId, payload }: { docId: string; payload: Uint8Array | ArrayBuffer }): void => {
    if (docId !== this.docId || this.destroyed) return;
    const data = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
    awarenessProtocol.applyAwarenessUpdate(this.awareness, data, this);
  };

  private onAwarenessQuery = ({ docId }: { docId: string }): void => {
    if (docId !== this.docId || this.status !== 'connected') return;
    if (this.awareness.getLocalState() === null) return;
    this.socket.emit('yjs:awareness', {
      docId: this.docId,
      payload: awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
    });
  };

  private onDocUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === this) return; // came from the server
    const enc = encoding.createEncoder();
    syncProtocol.writeUpdate(enc, update);
    // While disconnected the update stays in the local doc and is delivered by the next sync.
    this.send(encoding.toUint8Array(enc));
  };

  private onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ): void => {
    if (origin === this) return;
    const changed = added.concat(updated, removed);
    if (changed.length === 0 || !this.socket.connected || this.status !== 'connected') return;
    this.socket.emit('yjs:awareness', {
      docId: this.docId,
      payload: awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed),
    });
  };

  override destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], 'local');
    if (this.socket.connected) this.socket.emit('doc:leave', { docId: this.docId });
    this.doc.off('update', this.onDocUpdate);
    this.awareness.off('update', this.onAwarenessUpdate);
    this.socket.off('connect', this.onConnect);
    this.socket.off('disconnect', this.onDisconnect);
    this.socket.off('yjs:sync', this.onSync);
    this.socket.off('yjs:awareness', this.onAwareness);
    this.socket.off('yjs:awareness-query', this.onAwarenessQuery);
    this.socket.off('doc:access-changed', this.onAccessChanged);
    super.destroy();
  }
}
