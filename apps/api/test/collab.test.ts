import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SocketIOProvider } from '@syncspace/collab-client';
import type { PresenceUser } from '@syncspace/shared';
import { prisma } from '../src/lib/prisma.js';
import type { RunningServer } from '../src/server.js';
import { collab } from '../src/realtime/yjs/manager.js';
import {
  addMember,
  api,
  connectSocket,
  createDoc,
  createWorkspace,
  registerUser,
  resetDb,
  sleep,
  startTestServer,
  waitFor,
  type ClientSocket,
  type TestUser,
} from './helpers.js';

let server: RunningServer;
const cleanups: Array<() => void> = [];

interface Client {
  doc: Y.Doc;
  provider: SocketIOProvider;
  socket: ClientSocket;
  text: () => string;
}

async function client(user: TestUser, docId: string, port = server.port): Promise<Client> {
  const socket = await connectSocket(port, user.token);
  const doc = new Y.Doc();
  const provider = new SocketIOProvider(socket, docId, doc);
  cleanups.push(() => {
    provider.destroy();
    socket.disconnect();
    doc.destroy();
  });
  await waitFor(() => provider.synced || provider.status === 'denied');
  return { doc, provider, socket, text: () => doc.getText('t').toString() };
}

beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});
beforeEach(resetDb);
afterEach(async () => {
  while (cleanups.length) cleanups.pop()!();
  await sleep(30);
});

async function setup() {
  const owner = await registerUser(server, 'Owner');
  const member = await registerUser(server, 'Member');
  const ws = await createWorkspace(server, owner);
  await addMember(server, owner, member, ws.id);
  const doc = await createDoc(server, owner, ws.id, { title: 'Collab' });
  return { owner, member, ws, doc };
}

describe('collaborative editing', () => {
  it('converges concurrent edits from multiple clients', async () => {
    const { owner, member, doc } = await setup();
    const a = await client(owner, doc.id);
    const b = await client(member, doc.id);
    const c = await client(member, doc.id); // second tab of the same user
    // Concurrent inserts at the same position from three clients.
    a.doc.getText('t').insert(0, 'AAA');
    b.doc.getText('t').insert(0, 'BBB');
    c.doc.getText('t').insert(0, 'CCC');
    await waitFor(() => a.text().length === 9 && b.text().length === 9 && c.text().length === 9);
    expect(a.text()).toBe(b.text());
    expect(b.text()).toBe(c.text());
    // Interleaved edits + deletes keep converging.
    a.doc.getText('t').delete(0, 3);
    b.doc.getText('t').insert(b.text().length, '!');
    await waitFor(() => a.text() === b.text() && b.text() === c.text() && a.text().length === 7);
  });

  it('sends the full state to late joiners and to the server doc', async () => {
    const { owner, member, doc } = await setup();
    const a = await client(owner, doc.id);
    a.doc.getText('t').insert(0, 'hello world');
    await waitFor(() => collab.get(doc.id)?.doc.getText('t').toString() === 'hello world');
    const late = await client(member, doc.id);
    expect(late.text()).toBe('hello world');
  });

  it('rejects writes from viewers but still syncs to them', async () => {
    const { owner, ws, doc } = await setup();
    const viewer = await registerUser(server, 'Viewer');
    await api(server, owner)
      .post(`/api/documents/${doc.id}/permissions`)
      .send({ email: viewer.email, role: 'VIEWER' })
      .expect(201);
    const a = await client(owner, doc.id);
    const v = await client(viewer, doc.id);
    expect(v.provider.role).toBe('VIEWER');
    v.doc.getText('t').insert(0, 'malicious');
    a.doc.getText('t').insert(0, 'legit');
    await waitFor(() => v.text().includes('legit'));
    await sleep(150);
    expect(a.text()).toBe('legit');
    expect(collab.get(doc.id)!.doc.getText('t').toString()).toBe('legit');
    expect(ws.id).toBeTruthy();
  });

  it('denies sockets without access and unauthenticated sockets', async () => {
    const { doc } = await setup();
    const outsider = await registerUser(server, 'Outsider');
    const o = await client(outsider, doc.id);
    expect(o.provider.status).toBe('denied');
    await expect(connectSocket(server.port, 'garbage-token')).rejects.toThrow(/unauthorized/);
  });

  it('recovers offline edits after reconnection', async () => {
    const { owner, member, doc } = await setup();
    const a = await client(owner, doc.id);
    const b = await client(member, doc.id);
    a.doc.getText('t').insert(0, 'base ');
    await waitFor(() => b.text() === 'base ');

    a.socket.disconnect();
    await waitFor(() => a.provider.status === 'disconnected');
    a.doc.getText('t').insert(a.text().length, 'offline-A ');
    b.doc.getText('t').insert(0, 'online-B ');
    await sleep(100);
    expect(b.text()).not.toContain('offline-A');

    a.socket.connect();
    await waitFor(() => a.provider.synced);
    await waitFor(
      () => a.text() === b.text() && a.text().includes('offline-A') && a.text().includes('online-B'),
    );
  });

  it('persists to PostgreSQL and survives a server restart', async () => {
    const { owner, doc } = await setup();
    const a = await client(owner, doc.id);
    a.doc.getText('t').insert(0, 'durable content');
    await waitFor(() => collab.get(doc.id)?.doc.getText('t').toString() === 'durable content');
    await sleep(200); // > flush interval
    expect(await prisma.yUpdate.count({ where: { documentId: doc.id } })).toBeGreaterThan(0);

    // Restart: close() flushes and compacts every loaded doc.
    a.provider.destroy();
    a.socket.disconnect();
    await server.close();
    expect(collab.size).toBe(0);
    const snapshot = await prisma.ySnapshot.findUnique({ where: { documentId: doc.id } });
    expect(snapshot).not.toBeNull();
    expect(await prisma.yUpdate.count({ where: { documentId: doc.id } })).toBe(0); // compacted

    server = await startTestServer();
    const fresh = await client(owner, doc.id);
    expect(fresh.text()).toBe('durable content');
  });

  it('relays awareness (cursors) and removes it on disconnect', async () => {
    const { owner, member, doc } = await setup();
    const a = await client(owner, doc.id);
    const b = await client(member, doc.id);
    a.provider.awareness.setLocalStateField('user', { name: 'Owner', color: '#ff0000' });
    a.provider.awareness.setLocalStateField('cursor', { anchor: 1, head: 3 });
    await waitFor(() => b.provider.awareness.getStates().get(a.doc.clientID)?.cursor?.head === 3);
    // A late joiner sees existing cursors immediately.
    const c = await client(member, doc.id);
    await waitFor(() => c.provider.awareness.getStates().has(a.doc.clientID));
    a.socket.disconnect();
    await waitFor(() => !b.provider.awareness.getStates().has(a.doc.clientID));
  });

  it('tracks presence per user across multiple tabs', async () => {
    const { owner, member, doc } = await setup();
    const latest: PresenceUser[][] = [];
    const a = await client(owner, doc.id);
    a.socket.on('presence:doc', (p) => {
      if (p.docId === doc.id) latest.push(p.users);
    });
    const b1 = await client(member, doc.id);
    await client(member, doc.id);
    await waitFor(() => {
      const last = latest[latest.length - 1];
      return Boolean(
        last && last.length === 2 && last.find((u) => u.userId === member.id)?.connections === 2,
      );
    });
    b1.socket.disconnect();
    await waitFor(() => latest[latest.length - 1]?.find((u) => u.userId === member.id)?.connections === 1);
  });

  it('restores a version as a new change and keeps history intact', async () => {
    const { owner, member, doc } = await setup();
    const a = await client(owner, doc.id);
    const b = await client(member, doc.id);
    a.doc.getText('t').insert(0, 'version one');
    await waitFor(() => b.text() === 'version one');
    const v1 = await api(server, owner)
      .post(`/api/documents/${doc.id}/versions`)
      .send({ label: 'v1' })
      .expect(201);
    expect(v1.body.version).toMatchObject({ number: 1, reason: 'MANUAL', label: 'v1' });

    // replaceContent restores XmlFragment/Map content; exercise it with a page-shaped doc too.
    a.doc.getXmlFragment('default').insert(0, [new Y.XmlElement('paragraph')]);
    a.doc.getText('t').insert(0, 'CHANGED ');
    await waitFor(() => b.text().startsWith('CHANGED'));

    await api(server, owner)
      .post(`/api/documents/${doc.id}/versions/${v1.body.version.id}/restore`)
      .expect(200);
    await waitFor(() => b.doc.getXmlFragment('default').length === 0);
    const versions = await api(server, owner).get(`/api/documents/${doc.id}/versions`).expect(200);
    expect(versions.body.versions.map((v: { reason: string }) => v.reason)).toEqual([
      'RESTORE',
      'PRE_RESTORE',
      'MANUAL',
    ]);
    expect(versions.body.versions[0].restoredFromNumber).toBe(1);
    // Old version still retrievable and unchanged.
    const old = await api(server, member)
      .get(`/api/documents/${doc.id}/versions/${v1.body.version.id}`)
      .expect(200);
    const oldDoc = new Y.Doc();
    Y.applyUpdate(oldDoc, Buffer.from(old.body.version.state, 'base64'));
    expect(oldDoc.getText('t').toString()).toBe('version one');
    // Viewers/members without edit rights cannot restore: member is editor here, so check outsider.
    const outsider = await registerUser(server, 'Nope');
    await api(server, outsider)
      .post(`/api/documents/${doc.id}/versions/${v1.body.version.id}/restore`)
      .expect(404);
  });

  it('revokes live write access when a share is removed', async () => {
    const { owner, doc } = await setup();
    const guest = await registerUser(server, 'Guest');
    await api(server, owner)
      .post(`/api/documents/${doc.id}/permissions`)
      .send({ email: guest.email, role: 'EDITOR' })
      .expect(201);
    const a = await client(owner, doc.id);
    const g = await client(guest, doc.id);
    g.doc.getText('t').insert(0, 'ok ');
    await waitFor(() => a.text() === 'ok ');
    await api(server, owner).delete(`/api/documents/${doc.id}/permissions/${guest.id}`).expect(204);
    await waitFor(() => g.provider.status === 'denied');
    g.doc.getText('t').insert(0, 'after-revoke ');
    await sleep(200);
    expect(a.text()).toBe('ok ');
  });
});
