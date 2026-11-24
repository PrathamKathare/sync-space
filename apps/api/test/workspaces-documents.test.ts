import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../src/server.js';
import {
  addMember,
  api,
  createDoc,
  createWorkspace,
  registerUser,
  resetDb,
  startTestServer,
} from './helpers.js';

let server: RunningServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});
beforeEach(resetDb);

describe('workspaces', () => {
  it('creates a workspace with starter content and owner role', async () => {
    const owner = await registerUser(server, 'Owner');
    const ws = await createWorkspace(server, owner, 'Acme');
    const list = await api(server, owner).get('/api/workspaces').expect(200);
    expect(list.body.workspaces).toHaveLength(1);
    expect(list.body.workspaces[0]).toMatchObject({ name: 'Acme', role: 'OWNER', memberCount: 1 });
    const docs = await api(server, owner).get(`/api/workspaces/${ws.id}/documents`).expect(200);
    expect(docs.body.documents.map((d: { title: string }) => d.title).sort()).toEqual([
      'Getting started',
      'Team board',
    ]);
  });

  it('isolates workspaces: outsiders get 404 for every resource', async () => {
    const owner = await registerUser(server, 'Owner');
    const outsider = await registerUser(server, 'Mallory');
    const ws = await createWorkspace(server, owner);
    const doc = await createDoc(server, owner, ws.id, { title: 'Secret' });
    const o = api(server, outsider);
    await o.get(`/api/workspaces/${ws.id}`).expect(404);
    await o.get(`/api/workspaces/${ws.id}/documents`).expect(404);
    await o.get(`/api/workspaces/${ws.id}/members`).expect(404);
    await o.get(`/api/workspaces/${ws.id}/search?q=secret`).expect(404);
    await o.get(`/api/documents/${doc.id}`).expect(404);
    await o.patch(`/api/documents/${doc.id}`).send({ title: 'pwned' }).expect(404);
    await o.get(`/api/documents/${doc.id}/comments`).expect(404);
    await o.get(`/api/documents/${doc.id}/versions`).expect(404);
    await o.post(`/api/documents/${doc.id}/comments`).send({ body: 'hi' }).expect(404);
    await o.post(`/api/workspaces/${ws.id}/documents`).send({ title: 'x' }).expect(404);
    await o.get(`/api/workspaces/not-a-uuid/documents`).expect(400);
  });

  it('enforces role rules for members and admins', async () => {
    const owner = await registerUser(server, 'Owner');
    const admin = await registerUser(server, 'Admin');
    const member = await registerUser(server, 'Member');
    const ws = await createWorkspace(server, owner);
    await addMember(server, owner, admin, ws.id, 'ADMIN');
    await addMember(server, owner, member, ws.id, 'MEMBER');

    await api(server, member).patch(`/api/workspaces/${ws.id}`).send({ name: 'X' }).expect(403);
    await api(server, admin).patch(`/api/workspaces/${ws.id}`).send({ name: 'Renamed' }).expect(200);
    // Admins cannot promote to admin; owner can.
    await api(server, admin)
      .patch(`/api/workspaces/${ws.id}/members/${member.id}`)
      .send({ role: 'ADMIN' })
      .expect(403);
    await api(server, owner)
      .patch(`/api/workspaces/${ws.id}/members/${member.id}`)
      .send({ role: 'GUEST' })
      .expect(200);
    // Owner cannot be demoted or removed.
    await api(server, admin).delete(`/api/workspaces/${ws.id}/members/${owner.id}`).expect(403);
    await api(server, owner).post(`/api/workspaces/${ws.id}/leave`).expect(400);
    await api(server, admin).delete(`/api/workspaces/${ws.id}`).expect(403);
    await api(server, admin).delete(`/api/workspaces/${ws.id}/members/${member.id}`).expect(204);
    await api(server, member).get(`/api/workspaces/${ws.id}`).expect(404);
  });

  it('invitations are single-use, bound to email and expire', async () => {
    const owner = await registerUser(server, 'Owner');
    const invitee = await registerUser(server, 'Invitee');
    const other = await registerUser(server, 'Other');
    const ws = await createWorkspace(server, owner);
    const inv = await api(server, owner)
      .post(`/api/workspaces/${ws.id}/invitations`)
      .send({ email: invitee.email, role: 'MEMBER' })
      .expect(201);
    const token = String(inv.body.invitation.inviteUrl).split('/invite/')[1]!;
    const preview = await api(server).get(`/api/invitations/${token}`).expect(200);
    expect(preview.body.invitation).toMatchObject({ email: invitee.email, accepted: false, expired: false });
    await api(server, other).post(`/api/invitations/${token}/accept`).expect(403);
    await api(server, invitee).post(`/api/invitations/${token}/accept`).expect(200);
    await api(server, invitee).post(`/api/invitations/${token}/accept`).expect(400);
    await api(server).get('/api/invitations/bogus-token').expect(404);
    // Invitee received an in-app notification for the invite
    const notes = await api(server, invitee).get('/api/notifications').expect(200);
    expect(notes.body.items.some((n: { type: string }) => n.type === 'INVITATION')).toBe(true);
  });
});

describe('documents', () => {
  it('creates nested docs, moves them, prevents cycles', async () => {
    const owner = await registerUser(server, 'Owner');
    const ws = await createWorkspace(server, owner);
    const a = await createDoc(server, owner, ws.id, { title: 'A' });
    const b = await createDoc(server, owner, ws.id, { title: 'B', parentId: a.id });
    const c = await createDoc(server, owner, ws.id, { title: 'C', parentId: b.id });
    await api(server, owner).post(`/api/documents/${a.id}/move`).send({ parentId: c.id }).expect(400);
    await api(server, owner)
      .post(`/api/documents/${c.id}/move`)
      .send({ parentId: null, beforeId: a.id })
      .expect(200);
    const docs = await api(server, owner).get(`/api/workspaces/${ws.id}/documents`).expect(200);
    const roots = docs.body.documents.filter((d: { parentId: string | null }) => d.parentId === null);
    const order = roots
      .sort((x: { position: number }, y: { position: number }) => x.position - y.position)
      .map((d: { title: string }) => d.title);
    expect(order.indexOf('C')).toBeLessThan(order.indexOf('A'));
  });

  it('trash, restore and permanent delete cascade over subtrees', async () => {
    const owner = await registerUser(server, 'Owner');
    const ws = await createWorkspace(server, owner);
    const parent = await createDoc(server, owner, ws.id, { title: 'Parent' });
    const child = await createDoc(server, owner, ws.id, { title: 'Child', parentId: parent.id });
    await api(server, owner).delete(`/api/documents/${parent.id}`).expect(204);
    await api(server, owner).get(`/api/documents/${child.id}`).expect(200); // still readable via id (shows trashed)
    const trash = await api(server, owner).get(`/api/workspaces/${ws.id}/documents?trash=1`).expect(200);
    expect(trash.body.documents.map((d: { id: string }) => d.id).sort()).toEqual(
      [parent.id, child.id].sort(),
    );
    await api(server, owner).delete(`/api/documents/${child.id}/permanent`).expect(204);
    await api(server, owner).post(`/api/documents/${parent.id}/restore`).expect(200);
    const live = await api(server, owner).get(`/api/workspaces/${ws.id}/documents`).expect(200);
    expect(live.body.documents.some((d: { id: string }) => d.id === parent.id)).toBe(true);
    expect(live.body.documents.some((d: { id: string }) => d.id === child.id)).toBe(false);
    await api(server, owner).delete(`/api/documents/${parent.id}/permanent`).expect(400); // must be trashed first
  });

  it('private documents and explicit sharing (guests see only shared docs)', async () => {
    const owner = await registerUser(server, 'Owner');
    const member = await registerUser(server, 'Member');
    const guest = await registerUser(server, 'Guest');
    const ws = await createWorkspace(server, owner);
    await addMember(server, owner, member, ws.id, 'MEMBER');

    const priv = await createDoc(server, member, ws.id, { title: 'Diary', visibility: 'PRIVATE' });
    const pub = await createDoc(server, owner, ws.id, { title: 'Public' });
    await api(server, owner).get(`/api/documents/${priv.id}`).expect(200); // owner/admin see everything

    // Share the public doc with an outsider as VIEWER → they become a GUEST.
    await api(server, owner)
      .post(`/api/documents/${pub.id}/permissions`)
      .send({ email: guest.email, role: 'VIEWER' })
      .expect(201);
    const guestDocs = await api(server, guest).get(`/api/workspaces/${ws.id}/documents`).expect(200);
    expect(guestDocs.body.documents.map((d: { id: string }) => d.id)).toEqual([pub.id]);
    expect(guestDocs.body.documents[0].role).toBe('VIEWER');
    await api(server, guest).get(`/api/documents/${priv.id}`).expect(404);
    await api(server, guest).patch(`/api/documents/${pub.id}`).send({ title: 'x' }).expect(403);
    await api(server, guest).post(`/api/documents/${pub.id}/comments`).send({ body: 'hi' }).expect(403);
    await api(server, guest).post(`/api/workspaces/${ws.id}/documents`).send({ title: 'x' }).expect(403);

    // Upgrade to commenter → can comment, not edit
    await api(server, owner)
      .post(`/api/documents/${pub.id}/permissions`)
      .send({ email: guest.email, role: 'COMMENTER' })
      .expect(201);
    await api(server, guest).post(`/api/documents/${pub.id}/comments`).send({ body: 'hi' }).expect(201);
    await api(server, owner).delete(`/api/documents/${pub.id}/permissions/${guest.id}`).expect(204);
    await api(server, guest).get(`/api/documents/${pub.id}`).expect(404);

    // Share notification was delivered
    const notes = await api(server, guest).get('/api/notifications').expect(200);
    expect(
      notes.body.items.filter((n: { type: string }) => n.type === 'SHARE').length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('searches titles and content, respecting access', async () => {
    const owner = await registerUser(server, 'Owner');
    const member = await registerUser(server, 'Member');
    const ws = await createWorkspace(server, owner);
    await addMember(server, owner, member, ws.id);
    await createDoc(server, owner, ws.id, { title: 'Quarterly roadmap' });
    await createDoc(server, owner, ws.id, { title: 'Roadmap secrets', visibility: 'PRIVATE' });
    const ownerRes = await api(server, owner).get(`/api/workspaces/${ws.id}/search?q=roadmap`).expect(200);
    expect(ownerRes.body.results).toHaveLength(2);
    const memberRes = await api(server, member).get(`/api/workspaces/${ws.id}/search?q=roadmap`).expect(200);
    expect(memberRes.body.results.map((r: { title: string }) => r.title)).toEqual(['Quarterly roadmap']);
    // Starter page content is searchable
    const content = await api(server, owner)
      .get(`/api/workspaces/${ws.id}/search?q=collaborative`)
      .expect(200);
    expect(content.body.results.some((r: { title: string }) => r.title === 'Getting started')).toBe(true);
    // LIKE wildcards are escaped
    const wild = await api(server, owner)
      .get(`/api/workspaces/${ws.id}/search?q=${encodeURIComponent('%')}`)
      .expect(200);
    expect(wild.body.results).toHaveLength(0);
  });
});
