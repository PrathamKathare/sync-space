import { Router } from 'express';
import { cursorQuerySchema } from '@syncspace/shared';
import { prisma } from '../../lib/prisma.js';
import { requireAuth, userId } from '../../middleware/auth.js';
import { param, query } from '../../middleware/validate.js';
import { publicUserSelect } from '../users/dto.js';
import { toNotificationDTO } from './notifications.service.js';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get('/', async (req, res) => {
  const uid = userId(req);
  const { cursor, limit } = query(req, cursorQuerySchema);
  const unreadOnly = req.query.unread === '1';
  const rows = await prisma.notification.findMany({
    where: { userId: uid, ...(unreadOnly ? { readAt: null } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, limit);
  const actorIds = [...new Set(page.map((n) => n.actorId).filter((x): x is string => Boolean(x)))];
  const actors = new Map(
    (await prisma.user.findMany({ where: { id: { in: actorIds } }, select: publicUserSelect })).map((u) => [
      u.id,
      u,
    ]),
  );
  res.json({
    items: page.map((n) =>
      toNotificationDTO({ ...n, actor: n.actorId ? (actors.get(n.actorId) ?? null) : null }),
    ),
    nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
  });
});

notificationsRouter.get('/unread-count', async (req, res) => {
  res.json({ count: await prisma.notification.count({ where: { userId: userId(req), readAt: null } }) });
});

notificationsRouter.post('/read-all', async (req, res) => {
  await prisma.notification.updateMany({
    where: { userId: userId(req), readAt: null },
    data: { readAt: new Date() },
  });
  res.json({ ok: true });
});

notificationsRouter.post('/:nid/read', async (req, res) => {
  // Scoped by userId: users can never touch someone else's notifications.
  await prisma.notification.updateMany({
    where: { id: param(req, 'nid'), userId: userId(req), readAt: null },
    data: { readAt: new Date() },
  });
  res.json({ ok: true });
});
