import request from 'supertest';
import { io as ioClient, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@syncspace/shared';
import { prisma } from '../src/lib/prisma.js';
import { startServer, type RunningServer } from '../src/server.js';

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export async function resetDb(): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    await prisma.$executeRawUnsafe(
      `TRUNCATE ${tables.map((t) => `"public"."${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
    );
  }
}

let counter = 0;
export interface TestUser {
  id: string;
  email: string;
  name: string;
  token: string;
  cookies: string[];
}

export async function registerUser(server: RunningServer, name = 'User'): Promise<TestUser> {
  counter++;
  const email = `${name.toLowerCase().replace(/\W/g, '')}${counter}-${Date.now()}@example.com`;
  const res = await request(server.http)
    .post('/api/auth/register')
    .send({ name, email, password: 'password123' })
    .expect(201);
  return {
    id: res.body.user.id,
    email,
    name,
    token: res.body.accessToken,
    cookies: ([] as string[]).concat(res.headers['set-cookie'] ?? []),
  };
}

export function api(server: RunningServer, user?: TestUser) {
  const agent = request(server.http);
  const auth = (r: request.Test) => (user ? r.set('authorization', `Bearer ${user.token}`) : r);
  return {
    get: (url: string) => auth(agent.get(url)),
    post: (url: string) => auth(agent.post(url)),
    patch: (url: string) => auth(agent.patch(url)),
    delete: (url: string) => auth(agent.delete(url)),
  };
}

export async function createWorkspace(server: RunningServer, user: TestUser, name = 'Team') {
  const res = await api(server, user).post('/api/workspaces').send({ name }).expect(201);
  return res.body.workspace as { id: string; name: string };
}

export async function createDoc(
  server: RunningServer,
  user: TestUser,
  workspaceId: string,
  body: Record<string, unknown> = {},
) {
  const res = await api(server, user).post(`/api/workspaces/${workspaceId}/documents`).send(body).expect(201);
  return res.body.document as { id: string; type: string; role: string };
}

/** Adds `member` to the workspace through the real invitation flow. */
export async function addMember(
  server: RunningServer,
  owner: TestUser,
  member: TestUser,
  workspaceId: string,
  role: 'ADMIN' | 'MEMBER' | 'GUEST' = 'MEMBER',
) {
  const inv = await api(server, owner)
    .post(`/api/workspaces/${workspaceId}/invitations`)
    .send({ email: member.email, role })
    .expect(201);
  const token = String(inv.body.invitation.inviteUrl).split('/invite/')[1];
  await api(server, member).post(`/api/invitations/${token}/accept`).expect(200);
}

export function connectSocket(port: number, token: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const s: ClientSocket = ioClient(`http://localhost:${port}`, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', (e) => reject(e));
  });
}

export function waitFor(cond: () => boolean, timeoutMs = 5000, intervalMs = 20): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error('waitFor timed out'));
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function startTestServer(): Promise<RunningServer> {
  return startServer(0);
}
