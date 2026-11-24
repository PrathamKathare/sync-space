import { Router } from 'express';
import { env } from '../../config/env.js';
import { registry } from '../../lib/metrics.js';
import { prisma } from '../../lib/prisma.js';
import { redisHealthy } from '../../lib/redis.js';
import { safeEqual } from '../../lib/tokens.js';
import { INSTANCE_ID, collab } from '../../realtime/yjs/manager.js';

export const healthRouter = Router();
const startedAt = Date.now();

/** Liveness: the process is up. */
healthRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) });
});

/** Readiness: dependencies reachable. Load balancers should route only to ready instances. */
healthRouter.get('/ready', async (_req, res) => {
  const [db, redis] = await Promise.all([
    prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
    redisHealthy(),
  ]);
  const ok = db && redis !== false;
  res.status(ok ? 200 : 503).json({
    status: ok ? 'ready' : 'degraded',
    instanceId: INSTANCE_ID,
    checks: { database: db, redis: redis === null ? 'disabled' : redis },
    docsLoaded: collab.size,
  });
});

healthRouter.get('/metrics', async (req, res) => {
  if (env.METRICS_TOKEN) {
    const header = req.get('authorization') ?? '';
    if (!safeEqual(header, `Bearer ${env.METRICS_TOKEN}`)) {
      res.status(401).end();
      return;
    }
  }
  res.setHeader('Content-Type', registry.contentType);
  res.send(await registry.metrics());
});
