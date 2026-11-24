import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NotificationDTO } from '@syncspace/shared';
import type { RunningServer } from '../src/server.js';
import {
  addMember,
  api,
  connectSocket,
  createDoc,
  createWorkspace,
  registerUser,
  resetDb,
  startTestServer,
  waitFor,
  type ClientSocket,
} from './helpers.js';

let server: RunningServer;
const sockets: ClientSocket[] = [];
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});
beforeEach(resetDb);
afterEach(() => {
  while (sockets.length) sockets.pop()!.disconnect();
});

async function setup() {
  const owner = await registerUser(server, 'Owner');
  const member = await registerUser(server, 'Member');
  const ws = await createWorkspace(server, owner);
  await addMember(server, owner, member, ws.id);
  return { owner, member, ws };
}

describe('comments & notifications', () => {
  it('threads, mentions, replies, resolve and real-time notification delivery', async () => {
    const { owner, member, ws } = await setup();
    const doc = await createDoc(server, owner, ws.id, { title: 'Spec' });
    const memberSocket = await connectSocket(server.port, member.token);
    sockets.push(memberSocket);
    const received: NotificationDTO[] = [];
    memberSocket.on('notification:new', (n) => received.push(n));

    const root = await api(server, owner)
      .post(`/api/documents/${doc.id}/comments`)
      .send({ body: 'Can you review this @Member?', anchorText: 'the intro', mentionIds: [member.id] })
      .expect(201);
    await waitFor(() => received.some((n) => n.type === 'MENTION'));
    expect(received[0]!.data.documentId).toBe(doc.id);

    await api(server, member)
      .post(`/api/documents/${doc.id}/comments`)
      .send({ body: 'Looks good', parentId: root.body.comment.id })
      .expect(201);
    // Nested reply is rejected
    const reply = await api(server, owner)
      .post(`/api/documents/${doc.id}/comments`)
      .send({ body: 'thanks', parentId: root.body.comment.id })
      .expect(201);
    await api(server, owner)
      .post(`/api/documents/${doc.id}/comments`)
      .send({ body: 'x', parentId: reply.body.comment.id })
      .expect(400);

    const list = await api(server, member).get(`/api/documents/${doc.id}/comments`).expect(200);
    expect(list.body.comments).toHaveLength(1);
    expect(list.body.comments[0].replies).toHaveLength(2);
    expect(list.body.comments[0].anchorText).toBe('the intro');

    // Member was notified of the owner's reply in the thread
    await waitFor(() => received.some((n) => n.type === 'REPLY'));

    await api(server, member).post(`/api/comments/${root.body.comment.id}/resolve`).expect(200);
    const resolved = await api(server, owner).get(`/api/documents/${doc.id}/comments`).expect(200);
    expect(resolved.body.comments[0].resolvedBy.id).toBe(member.id);

    // Only authors edit; author or admins delete
    await api(server, member)
      .patch(`/api/comments/${root.body.comment.id}`)
      .send({ body: 'hijack' })
      .expect(403);
    await api(server, member).delete(`/api/comments/${root.body.comment.id}`).expect(403);
    await api(server, owner).delete(`/api/comments/${root.body.comment.id}`).expect(204);
    const after = await api(server, owner).get(`/api/documents/${doc.id}/comments`).expect(200);
    expect(after.body.comments).toHaveLength(0);

    // Unread counts and read state
    const count = await api(server, member).get('/api/notifications/unread-count').expect(200);
    expect(count.body.count).toBeGreaterThanOrEqual(2);
    const first = (await api(server, member).get('/api/notifications').expect(200)).body.items[0];
    await api(server, owner).post(`/api/notifications/${first.id}/read`).expect(200); // other user: no effect
    expect((await api(server, member).get('/api/notifications/unread-count')).body.count).toBe(
      count.body.count,
    );
    await api(server, member).post('/api/notifications/read-all').expect(200);
    expect((await api(server, member).get('/api/notifications/unread-count')).body.count).toBe(0);
  });

  it('does not deliver mentions to users without access', async () => {
    const { owner, member, ws } = await setup();
    const outsider = await registerUser(server, 'Outsider');
    const doc = await createDoc(server, owner, ws.id, { title: 'Private', visibility: 'PRIVATE' });
    await api(server, owner)
      .post(`/api/documents/${doc.id}/comments`)
      .send({ body: 'hey', mentionIds: [member.id, outsider.id] })
      .expect(201);
    const mentions = async (u: typeof member) =>
      (await api(server, u).get('/api/notifications').expect(200)).body.items.filter(
        (n: { type: string }) => n.type === 'MENTION',
      );
    expect(await mentions(member)).toHaveLength(0);
    expect(await mentions(outsider)).toHaveLength(0);
  });
});

describe('kanban boards', () => {
  it('creates, moves and reorders cards with live change events', async () => {
    const { owner, member, ws } = await setup();
    const board = await createDoc(server, owner, ws.id, { title: 'Sprint', type: 'BOARD' });
    const s = await connectSocket(server.port, member.token);
    sockets.push(s);
    const events: string[] = [];
    s.on('board:changed', (e) => events.push(e.action));
    const join = await s.emitWithAck('doc:join', { docId: board.id });
    expect(join.ok).toBe(true);

    const initial = await api(server, member).get(`/api/documents/${board.id}/board`).expect(200);
    const [todo, doing] = initial.body.board.columns;
    expect(initial.body.board.columns.map((c: { title: string }) => c.title)).toEqual([
      'To do',
      'In progress',
      'Done',
    ]);

    const c1 = (
      await api(server, owner)
        .post(`/api/documents/${board.id}/board/cards`)
        .send({ columnId: todo.id, title: 'One' })
        .expect(201)
    ).body.card;
    const c2 = (
      await api(server, owner)
        .post(`/api/documents/${board.id}/board/cards`)
        .send({ columnId: todo.id, title: 'Two' })
        .expect(201)
    ).body.card;
    await waitFor(() => events.filter((e) => e === 'card.created').length === 2);

    // Move "Two" before "One"
    await api(server, owner).patch(`/api/board/cards/${c2.id}`).send({ beforeId: c1.id }).expect(200);
    // Move "One" to another column, assign + label + due date
    await api(server, owner)
      .patch(`/api/board/cards/${c1.id}`)
      .send({
        columnId: doing.id,
        beforeId: null,
        assigneeId: member.id,
        labels: ['bug'],
        dueDate: new Date('2030-01-01').toISOString(),
      })
      .expect(200);
    const after = (await api(server, member).get(`/api/documents/${board.id}/board`).expect(200)).body.board;
    expect(after.columns[0].cards.map((c: { title: string }) => c.title)).toEqual(['Two']);
    expect(after.columns[1].cards[0]).toMatchObject({ title: 'One', assigneeId: member.id, labels: ['bug'] });
    await waitFor(() => events.includes('card.updated'));
    // Assignment notification
    const notes = (await api(server, member).get('/api/notifications').expect(200)).body.items;
    expect(notes.some((n: { title: string }) => n.title.includes('assigned you'))).toBe(true);

    // Cross-board column injection is rejected
    const other = await createDoc(server, owner, ws.id, { title: 'Other', type: 'BOARD' });
    const otherCol = (await api(server, owner).get(`/api/documents/${other.id}/board`)).body.board.columns[0];
    await api(server, owner).patch(`/api/board/cards/${c1.id}`).send({ columnId: otherCol.id }).expect(404);
    await api(server, owner)
      .post(`/api/documents/${board.id}/board/cards`)
      .send({ columnId: otherCol.id, title: 'x' })
      .expect(404);

    // Columns
    const col = (
      await api(server, owner)
        .post(`/api/documents/${board.id}/board/columns`)
        .send({ title: 'Review' })
        .expect(201)
    ).body.column;
    await api(server, owner)
      .patch(`/api/board/columns/${col.id}`)
      .send({ title: 'QA', beforeId: todo.id })
      .expect(200);
    const cols = (await api(server, owner).get(`/api/documents/${board.id}/board`)).body.board.columns;
    expect(cols[0].title).toBe('QA');
    await api(server, owner).delete(`/api/board/columns/${col.id}`).expect(204);
    await api(server, owner).delete(`/api/board/cards/${c2.id}`).expect(204);
  });
});

describe('file uploads', () => {
  const PNG = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ffbf1e000502027fa1e2a1d50000000049454e44ae426082',
    'hex',
  );

  it('accepts valid files, serves them with safe headers and enforces access', async () => {
    const { owner, member, ws } = await setup();
    const outsider = await registerUser(server, 'Outsider');
    const up = await api(server, owner)
      .post(`/api/workspaces/${ws.id}/files`)
      .attach('file', PNG, { filename: '../../evil<script>.png', contentType: 'image/png' })
      .expect(201);
    expect(up.body.file.filename).not.toContain('/');
    expect(up.body.file.filename).not.toContain('<');
    const id = up.body.file.id;

    const dl = await api(server, member).get(`/api/files/${id}/content`).expect(200);
    expect(dl.headers['content-type']).toBe('image/png');
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    expect(dl.headers['content-security-policy']).toContain('sandbox');
    await api(server, outsider).get(`/api/files/${id}/content`).expect(404);
    await api(server).get(`/api/files/${id}/content`).expect(401);

    const list = await api(server, member).get(`/api/workspaces/${ws.id}/files`).expect(200);
    expect(list.body.files).toHaveLength(1);
    await api(server, member).delete(`/api/files/${id}`).expect(403);
    await api(server, owner).delete(`/api/files/${id}`).expect(204);
  });

  it('rejects disallowed types, spoofed content and oversized files', async () => {
    const { owner, ws } = await setup();
    await api(server, owner)
      .post(`/api/workspaces/${ws.id}/files`)
      .attach('file', Buffer.from('<svg onload="alert(1)"/>'), {
        filename: 'x.svg',
        contentType: 'image/svg+xml',
      })
      .expect(415);
    await api(server, owner)
      .post(`/api/workspaces/${ws.id}/files`)
      .attach('file', Buffer.from('MZ\x90\x00 definitely an exe'), {
        filename: 'cat.png',
        contentType: 'image/png',
      })
      .expect(415);
    await api(server, owner)
      .post(`/api/workspaces/${ws.id}/files`)
      .attach('file', Buffer.alloc(2 * 1024 * 1024, 0x61), { filename: 'big.txt', contentType: 'text/plain' })
      .expect(413);
    await api(server, owner)
      .post(`/api/workspaces/${ws.id}/files`)
      .attach('file', Buffer.from('plain text notes'), { filename: 'notes.txt', contentType: 'text/plain' })
      .expect(201);
  });
});

describe('activity feed', () => {
  it('records workspace activity and hides private documents from members', async () => {
    const { owner, member, ws } = await setup();
    await createDoc(server, owner, ws.id, { title: 'Hidden', visibility: 'PRIVATE' });
    await createDoc(server, owner, ws.id, { title: 'Visible' });
    const ownerFeed = (await api(server, owner).get(`/api/workspaces/${ws.id}/activity`).expect(200)).body
      .items;
    const memberFeed = (await api(server, member).get(`/api/workspaces/${ws.id}/activity`).expect(200)).body
      .items;
    const titles = (items: { data: { title?: string } }[]) => items.map((i) => i.data.title).filter(Boolean);
    expect(titles(ownerFeed)).toContain('Hidden');
    expect(titles(memberFeed)).not.toContain('Hidden');
    expect(titles(memberFeed)).toContain('Visible');
  });
});
