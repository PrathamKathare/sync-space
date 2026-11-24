import { Router } from 'express';
import { cursorQuerySchema, type ActivityDTO } from '@syncspace/shared';
import { prisma } from '../../lib/prisma.js';
import { requireAuth, userId } from '../../middleware/auth.js';
import { param, query } from '../../middleware/validate.js';
import { listAccessibleDocuments } from '../documents/documents.service.js';
import { publicUserSelect, toPublicUser } from '../users/dto.js';
import { requireMember } from '../workspaces/access.js';

/** Mounted at /workspaces/:wid/activity */
export const activityRouter = Router({ mergeParams: true });
activityRouter.use(requireAuth);

activityRouter.get('/', async (req, res) => {
  const wid = param(req, 'wid');
  const uid = userId(req);
  const role = await requireMember(wid, uid);
  const { cursor, limit } = query(req, cursorQuerySchema);
  const rows = await prisma.activity.findMany({
    where: { workspaceId: wid },
    include: { actor: { select: publicUserSelect } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  let page = rows.slice(0, limit);
  // Hide activity about documents the requester cannot see (private pages, guests).
  if (role !== 'OWNER' && role !== 'ADMIN') {
    const visible = new Set((await listAccessibleDocuments(wid, uid)).map((d) => d.id));
    page = page.filter((a) => a.entityType !== 'document' || visible.has(a.entityId));
    if (role === 'GUEST') page = page.filter((a) => a.entityType === 'document');
  }
  const items: ActivityDTO[] = page.map((a) => ({
    id: a.id,
    type: a.type,
    entityType: a.entityType,
    entityId: a.entityId,
    data: a.data as Record<string, unknown>,
    createdAt: a.createdAt.toISOString(),
    actor: toPublicUser(a.actor),
  }));
  res.json({ items, nextCursor: rows.length > limit ? rows[limit - 1]!.id : null });
});
