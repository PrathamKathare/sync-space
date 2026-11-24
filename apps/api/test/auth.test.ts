import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import type { RunningServer } from '../src/server.js';
import { api, registerUser, resetDb, sleep, startTestServer } from './helpers.js';

let server: RunningServer;

function refreshCookie(setCookie: string[] | string | undefined): string {
  const list = ([] as string[]).concat(setCookie ?? []);
  const c = list.find((x) => x.startsWith('ss_rt='));
  if (!c) throw new Error('no refresh cookie');
  return c.split(';')[0]!;
}

beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});
beforeEach(resetDb);

describe('registration & login', () => {
  it('registers, sets secure cookies and hashes the password', async () => {
    const res = await api(server)
      .post('/api/auth/register')
      .send({ name: 'Ada', email: 'ADA@example.com ', password: 'password123' })
      .expect(201);
    expect(res.body.user).toMatchObject({ name: 'Ada', email: 'ada@example.com' });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.accessToken).toBeTypeOf('string');
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const rt = cookies.find((c) => c.startsWith('ss_rt='))!;
    expect(rt).toMatch(/HttpOnly/i);
    expect(rt).toMatch(/Path=\/api\/auth/);
    expect(rt).toMatch(/SameSite=Lax/i);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'ada@example.com' } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('rejects duplicate emails and weak passwords', async () => {
    await api(server)
      .post('/api/auth/register')
      .send({ name: 'A', email: 'a@example.com', password: 'password123' })
      .expect(201);
    await api(server)
      .post('/api/auth/register')
      .send({ name: 'B', email: 'a@example.com', password: 'password123' })
      .expect(409);
    const weak = await api(server)
      .post('/api/auth/register')
      .send({ name: 'C', email: 'c@example.com', password: 'short' })
      .expect(400);
    expect(weak.body.error.code).toBe('BAD_REQUEST');
  });

  it('logs in with correct credentials only, without revealing which part was wrong', async () => {
    const u = await registerUser(server, 'Bob');
    await api(server).post('/api/auth/login').send({ email: u.email, password: 'password123' }).expect(200);
    const bad = await api(server)
      .post('/api/auth/login')
      .send({ email: u.email, password: 'wrongpass1' })
      .expect(401);
    const unknown = await api(server)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrongpass1' })
      .expect(401);
    expect(bad.body.error.message).toBe(unknown.body.error.message);
    const audits = await prisma.auditLog.count({ where: { action: 'auth.login_failed' } });
    expect(audits).toBe(2);
  });

  it('exposes rate-limit headers on auth endpoints', async () => {
    const res = await api(server)
      .post('/api/auth/login')
      .send({ email: 'x@example.com', password: 'whatever1' });
    expect(res.headers['ratelimit-policy'] ?? res.headers['ratelimit']).toBeDefined();
  });
});

describe('protected routes', () => {
  it('requires a valid bearer token', async () => {
    await api(server).get('/api/auth/me').expect(401);
    await api(server).get('/api/auth/me').set('authorization', 'Bearer not-a-jwt').expect(401);
    const u = await registerUser(server, 'Cy');
    const me = await api(server, u).get('/api/auth/me').expect(200);
    expect(me.body.user.id).toBe(u.id);
  });

  it('updates the profile with validation', async () => {
    const u = await registerUser(server, 'Dee');
    await api(server, u).patch('/api/auth/me').send({ name: 'Dee Dee', color: '#123456' }).expect(200);
    await api(server, u).patch('/api/auth/me').send({ color: 'red' }).expect(400);
    const me = await api(server, u).get('/api/auth/me').expect(200);
    expect(me.body.user).toMatchObject({ name: 'Dee Dee', color: '#123456' });
  });
});

describe('refresh token rotation', () => {
  it('requires the CSRF header and an allowed origin', async () => {
    const u = await registerUser(server, 'Eve');
    const cookie = refreshCookie(u.cookies);
    await api(server).post('/api/auth/refresh').set('cookie', cookie).expect(403);
    await api(server)
      .post('/api/auth/refresh')
      .set('cookie', cookie)
      .set('x-syncspace-csrf', '1')
      .set('origin', 'https://evil.example')
      .expect(403);
  });

  it('rotates the refresh token and detects reuse (revoking the family)', async () => {
    const u = await registerUser(server, 'Fay');
    const first = refreshCookie(u.cookies);
    const r1 = await api(server)
      .post('/api/auth/refresh')
      .set('cookie', first)
      .set('x-syncspace-csrf', '1')
      .expect(200);
    const second = refreshCookie(r1.headers['set-cookie']);
    expect(second).not.toBe(first);
    expect(r1.body.accessToken).toBeTypeOf('string');

    // The rotated token used again inside the grace window (parallel tabs) still works without a new cookie.
    const grace = await api(server)
      .post('/api/auth/refresh')
      .set('cookie', first)
      .set('x-syncspace-csrf', '1')
      .expect(200);
    expect(
      ([] as string[])
        .concat(grace.headers['set-cookie'] ?? [])
        .some((c) => c.startsWith('ss_rt=') && !c.startsWith('ss_rt=;')),
    ).toBe(false);

    // Outside the grace window, reuse = theft: the whole family dies.
    await prisma.refreshToken.updateMany({
      where: { revokedAt: { not: null } },
      data: { revokedAt: new Date(Date.now() - 60_000) },
    });
    await api(server).post('/api/auth/refresh').set('cookie', first).set('x-syncspace-csrf', '1').expect(401);
    await api(server)
      .post('/api/auth/refresh')
      .set('cookie', second)
      .set('x-syncspace-csrf', '1')
      .expect(401);
    expect(await prisma.auditLog.count({ where: { action: 'auth.refresh_reuse_detected' } })).toBe(1);
  });

  it('logout revokes the session', async () => {
    const u = await registerUser(server, 'Gus');
    const cookie = refreshCookie(u.cookies);
    await api(server).post('/api/auth/logout').set('cookie', cookie).set('x-syncspace-csrf', '1').expect(204);
    await api(server)
      .post('/api/auth/refresh')
      .set('cookie', cookie)
      .set('x-syncspace-csrf', '1')
      .expect(401);
  });

  it('lists and revokes sessions; password change signs out other sessions', async () => {
    const u = await registerUser(server, 'Hal');
    await sleep(5);
    const login = await api(server)
      .post('/api/auth/login')
      .send({ email: u.email, password: 'password123' })
      .expect(200);
    const second = { ...u, token: login.body.accessToken as string };
    const sessions = await api(server, u).get('/api/auth/sessions').expect(200);
    expect(sessions.body.sessions).toHaveLength(2);
    expect(sessions.body.sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    await api(server, second)
      .post('/api/auth/change-password')
      .send({ currentPassword: 'nope', newPassword: 'newpassword1' })
      .expect(400);
    await api(server, second)
      .post('/api/auth/change-password')
      .send({ currentPassword: 'password123', newPassword: 'newpassword1' })
      .expect(204);
    const after = await api(server, second).get('/api/auth/sessions').expect(200);
    expect(after.body.sessions).toHaveLength(1);
    await api(server).post('/api/auth/login').send({ email: u.email, password: 'newpassword1' }).expect(200);
  });
});
