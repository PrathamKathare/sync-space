'use client';
import { useEffect, useState } from 'react';
import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import { SocketIOProvider, type ProviderStatus } from '@syncspace/collab-client';
import type { DocRole, UserDTO } from '@syncspace/shared';
import { getSocket } from './socket';

export interface CollabState {
  doc: Y.Doc;
  provider: SocketIOProvider;
  status: ProviderStatus;
  synced: boolean;
  role: DocRole | null;
  /** True once either the server or the local IndexedDB copy has loaded content. */
  ready: boolean;
}

const IDB_PREFIX = 'syncspace-doc-';

/**
 * Creates a Y.Doc bound to the server (SocketIOProvider) and to IndexedDB (offline copy: reloading
 * while offline keeps unsynced edits, which are pushed on the next successful sync).
 */
export function useCollabDoc(docId: string, user: UserDTO | null): CollabState | null {
  const [state, setState] = useState<CollabState | null>(null);

  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    const doc = new Y.Doc();
    const idb = new IndexeddbPersistence(`${IDB_PREFIX}${docId}`, doc);
    const provider = new SocketIOProvider(getSocket(), docId, doc);

    let localLoaded = false;
    const update = () =>
      setState({
        doc,
        provider,
        status: provider.status,
        synced: provider.synced,
        role: provider.role,
        ready: provider.synced || localLoaded,
      });
    idb.on('synced', () => {
      localLoaded = true;
      update();
    });
    const onStatus = ({ status }: { status: ProviderStatus }) => {
      // Lost access: wipe the local offline copy so revoked content does not linger in the browser.
      if (status === 'denied') void idb.clearData();
      update();
    };
    provider.on('status', onStatus);
    provider.on('synced', update);
    provider.on('role', update);
    update();
    return () => {
      provider.off('status', onStatus);
      provider.off('synced', update);
      provider.off('role', update);
      provider.destroy();
      void idb.destroy();
      doc.destroy();
      setState(null);
    };
  }, [docId, userId]);

  // Identity shown on remote cursors; updated in place when the profile changes.
  const name = user?.name;
  const color = user?.color;
  const provider = state?.provider;
  useEffect(() => {
    if (provider && userId) provider.awareness.setLocalStateField('user', { id: userId, name, color });
  }, [provider, userId, name, color]);

  return state;
}

/** Remove every cached document on logout (shared computers). */
export async function clearOfflineCache(): Promise<void> {
  if (typeof indexedDB === 'undefined' || !('databases' in indexedDB)) return;
  const dbs = await indexedDB.databases();
  await Promise.all(
    dbs
      .filter((d) => d.name?.startsWith(IDB_PREFIX))
      .map(
        (d) =>
          new Promise<void>((resolve) => {
            const req = indexedDB.deleteDatabase(d.name!);
            req.onsuccess = req.onerror = req.onblocked = () => resolve();
          }),
      ),
  );
}
