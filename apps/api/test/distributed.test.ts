/**
 * Multi-instance verification: two real API processes share PostgreSQL + Redis. Clients connected to
 * different instances must converge (Socket.IO Redis adapter + Yjs fan-out channel), see each other's
 * presence and cursors, and survive a hard crash of the instance they were connected to.
 *
 * Skipped automatically when Redis is not reachable.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import * as Y from 'yjs';
import { SocketIOProvider } from '@syncspace/collab-client';
import { TEST_DATABASE_URL } from '../vitest.config.js';
import { connectSocket, resetDb, sleep, waitFor, type ClientSocket } from './helpers.js';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/1';
const PORTS = [4101, 4102];

async function redisAvailable(): Promise<boolean> {
  const r = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null });
  try {
    await r.connect();
    await r.flushdb();
    return (await r.ping()) === 'PONG';
  } catch {
    return false;
  } finally {
    r.disconnect();
  }
}

function startInstance(port: number): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      DATABASE_URL: TEST_DATABASE_URL,
      REDIS_URL,
      LOG_LEVEL: 'silent',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr?.on('data', (d) => (stderr += String(d)));
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = async () => {
      try {
        const res = await fetch(`http://localhost:${port}/ready`);
        if (res.ok) return resolve(child);
      } catch {
        /* not up yet */
      }
      if (child.exitCode !== null) return reject(new Error(`instance exited: ${stderr}`));
      if (Date.now() - started > 30_000)
        return reject(new Error(`instance on ${port} did not start: ${stderr}`));
      setTimeout(poll, 250);
    };
    void poll();
  });
}

async function http(
  port: number,
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
) {
  const res = await fetch(`http://localhost:${port}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const available = await redisAvailable();
const instances: ChildProcess[] = [];
const sockets: ClientSocket[] = [];

describe.skipIf(!available)('distributed (2 instances + Redis)', () => {
  let tokenA = '';
  let tokenB = '';
  let docId = '';

  beforeAll(async () => {
    await resetDb();
    instances.push(...(await Promise.all(PORTS.map(startInstance))));
    const a = await http(PORTS[0]!, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Alice', email: 'alice@dist.test', password: 'password123' },
    });
    const b = await http(PORTS[1]!, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Bob', email: 'bob@dist.test', password: 'password123' },
    });
    tokenA = a.body.accessToken;
    tokenB = b.body.accessToken;
    const ws = await http(PORTS[0]!, '/api/workspaces', {
      method: 'POST',
      token: tokenA,
      body: { name: 'Dist' },
    });
    const inv = await http(PORTS[0]!, `/api/workspaces/${ws.body.workspace.id}/invitations`, {
      method: 'POST',
      token: tokenA,
      body: { email: 'bob@dist.test' },
    });
    const token = String(inv.body.invitation.inviteUrl).split('/invite/')[1];
    expect(
      (await http(PORTS[1]!, `/api/invitations/${token}/accept`, { method: 'POST', token: tokenB })).status,
    ).toBe(200);
    const doc = await http(PORTS[0]!, `/api/workspaces/${ws.body.workspace.id}/documents`, {
      method: 'POST',
      token: tokenA,
      body: { title: 'Shared' },
    });
    docId = doc.body.document.id;
  }, 90_000);

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    for (const p of instances) p.kill();
    await sleep(300);
  });

  async function client(port: number, token: string, doc = new Y.Doc()) {
    const socket = await connectSocket(port, token);
    sockets.push(socket);
    const provider = new SocketIOProvider(socket, docId, doc);
    await waitFor(() => provider.synced, 10_000);
    return { socket, provider, doc, text: () => doc.getText('t').toString() };
  }

  it('converges edits between clients on different instances', async () => {
    const a = await client(PORTS[0]!, tokenA);
    const b = await client(PORTS[1]!, tokenB);
    a.doc.getText('t').insert(0, 'from-A ');
    b.doc.getText('t').insert(0, 'from-B ');
    await waitFor(
      () => a.text() === b.text() && a.text().includes('from-A') && a.text().includes('from-B'),
      10_000,
    );

    // A third client joining instance B gets state that originated on instance A.
    const c = await client(PORTS[1]!, tokenA);
    expect(c.text()).toBe(a.text());

    // Cross-instance awareness + presence
    a.provider.awareness.setLocalStateField('user', { name: 'Alice' });
    await waitFor(() => b.provider.awareness.getStates().get(a.doc.clientID)?.user?.name === 'Alice', 10_000);
    let users: { userId: string }[] = [];
    b.socket.on('presence:doc', (p) => (users = p.users));
    const extra = await client(PORTS[0]!, tokenA);
    await waitFor(() => users.length === 2, 10_000);
    extra.provider.destroy();
    [a, b, c].forEach((x) => x.provider.destroy());
  }, 60_000);

  it('recovers when the instance a client was connected to crashes', async () => {
    const shared = new Y.Doc();
    const a = await client(PORTS[0]!, tokenA, shared);
    const watcher = await client(PORTS[1]!, tokenB);
    a.doc.getText('t').insert(0, 'before-crash ');
    await waitFor(() => watcher.text().includes('before-crash'), 10_000);

    // Hard kill instance A immediately after an edit (no graceful flush on that process).
    a.doc.getText('t').insert(0, 'last-second ');
    instances[0]!.kill('SIGKILL');
    await waitFor(() => a.provider.status === 'disconnected', 10_000);
    a.provider.destroy();

    // The client re-attaches to instance B with its local doc; sync heals anything that was lost.
    const resumed = await client(PORTS[1]!, tokenA, shared);
    await waitFor(() => watcher.text().includes('last-second') && watcher.text() === resumed.text(), 10_000);

    // And it is durable: a brand-new instance loading from Postgres sees everything.
    await sleep(800);
    instances[0] = await startInstance(PORTS[0]!);
    const fresh = await client(PORTS[0]!, tokenB);
    expect(fresh.text()).toBe(watcher.text());
  }, 90_000);
});
