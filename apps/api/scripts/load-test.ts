/**
 * Real-time load test. Spins up N Yjs clients spread over D documents on a running API and measures
 * end-to-end propagation latency (client A writes → client B observes), throughput and convergence.
 *
 *   pnpm --filter @syncspace/api load-test -- --clients 60 --docs 3 --seconds 20 --rate 5
 *
 * Env: LOAD_API_URL (default http://localhost:4000). Creates its own throwaway user/workspace.
 */
import { performance } from 'node:perf_hooks';
import { io } from 'socket.io-client';
import * as Y from 'yjs';
import { SocketIOProvider, type CollabSocket } from '@syncspace/collab-client';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split('--')
    .filter(Boolean)
    .map((a) => a.trim().split(/\s+/) as [string, string]),
);
const API = process.env.LOAD_API_URL ?? 'http://localhost:4000';
const CLIENTS = Number(args.clients ?? 50);
const DOCS = Number(args.docs ?? 2);
const SECONDS = Number(args.seconds ?? 15);
const RATE = Number(args.rate ?? 4); // edits per second per client

async function http<T>(
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) throw new Error(`${path} → ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

async function main(): Promise<void> {
  const tag = Date.now().toString(36);
  const { accessToken } = await http<{ accessToken: string }>('/api/auth/register', {
    method: 'POST',
    body: { name: 'Load Tester', email: `load-${tag}@load.test`, password: 'LoadTest123' },
  });
  const { workspace } = await http<{ workspace: { id: string } }>('/api/workspaces', {
    method: 'POST',
    token: accessToken,
    body: { name: `Load ${tag}` },
  });
  const docIds: string[] = [];
  for (let i = 0; i < DOCS; i++) {
    const { document } = await http<{ document: { id: string } }>(
      `/api/workspaces/${workspace.id}/documents`,
      {
        method: 'POST',
        token: accessToken,
        body: { title: `Load doc ${i}` },
      },
    );
    docIds.push(document.id);
  }

  console.log(`Connecting ${CLIENTS} clients to ${DOCS} docs on ${API} …`);
  const latencies: number[] = [];
  let sent = 0;
  const clients = await Promise.all(
    Array.from({ length: CLIENTS }, async (_, i) => {
      const socket: CollabSocket = io(API, {
        auth: { token: accessToken },
        transports: ['websocket'],
        forceNew: true,
      });
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });
      const doc = new Y.Doc();
      const docId = docIds[i % DOCS]!;
      const provider = new SocketIOProvider(socket, docId, doc);
      // Every probe value is a send timestamp; remote observers measure propagation latency.
      doc.getMap<number>('probe').observe((e) => {
        if (e.transaction.local) return;
        const now = performance.timeOrigin + performance.now();
        e.keysChanged.forEach((k) => {
          const v = doc.getMap<number>('probe').get(k);
          if (typeof v === 'number') latencies.push(now - v);
        });
      });
      return { socket, doc, provider, id: i };
    }),
  );
  const started = Date.now();
  while (!clients.every((c) => c.provider.synced)) {
    if (Date.now() - started > 30_000) throw new Error('clients did not sync');
    await new Promise((r) => setTimeout(r, 50));
  }
  console.log(
    `All clients synced in ${Date.now() - started} ms. Editing for ${SECONDS}s at ${RATE}/s/client …`,
  );

  const timers = clients.map((c) =>
    setInterval(
      () => {
        c.doc.transact(() => {
          c.doc.getText('t').insert(c.doc.getText('t').length, `${c.id % 10}`);
          c.doc.getMap<number>('probe').set(String(c.id), performance.timeOrigin + performance.now());
        });
        sent++;
      },
      Math.round(1000 / RATE),
    ),
  );
  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  timers.forEach(clearInterval);

  // Convergence: all replicas of each doc must be identical.
  await new Promise((r) => setTimeout(r, 2000));
  let diverged = 0;
  for (const docId of docIds) {
    const replicas = clients.filter((c) => c.provider.docId === docId);
    const ref = replicas[0]!.doc.getText('t').toString();
    diverged += replicas.filter((c) => c.doc.getText('t').toString() !== ref).length;
  }

  latencies.sort((a, b) => a - b);
  const result = {
    clients: CLIENTS,
    docs: DOCS,
    seconds: SECONDS,
    editsSent: sent,
    editsPerSecond: Math.round(sent / SECONDS),
    deliveriesObserved: latencies.length,
    latencyMs: {
      p50: +pct(latencies, 50).toFixed(1),
      p95: +pct(latencies, 95).toFixed(1),
      p99: +pct(latencies, 99).toFixed(1),
      max: +(latencies[latencies.length - 1] ?? NaN).toFixed(1),
    },
    divergedReplicas: diverged,
  };
  console.log(JSON.stringify(result, null, 2));
  clients.forEach((c) => {
    c.provider.destroy();
    c.socket.disconnect();
  });
  process.exit(diverged === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
