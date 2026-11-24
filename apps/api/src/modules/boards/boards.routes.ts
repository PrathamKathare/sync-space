import { Router, type Request } from 'express';
import {
  createCardSchema,
  createColumnSchema,
  positionForInsert,
  POSITION_STEP,
  updateCardSchema,
  updateColumnSchema,
  type BoardCardDTO,
  type BoardDTO,
} from '@syncspace/shared';
import { recordActivity } from '../../lib/audit.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { prisma, type BoardCard, type Tx } from '../../lib/prisma.js';
import { requireAuth, userId } from '../../middleware/auth.js';
import { body, param } from '../../middleware/validate.js';
import { emitToDoc } from '../../realtime/emitter.js';
import { requireDocRole } from '../documents/access.js';
import { notify } from '../notifications/notifications.service.js';

function cardDTO(c: BoardCard): BoardCardDTO {
  return {
    id: c.id,
    columnId: c.columnId,
    title: c.title,
    description: c.description,
    position: c.position,
    assigneeId: c.assigneeId,
    dueDate: c.dueDate?.toISOString() ?? null,
    labels: c.labels,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

async function boardAccess(req: Request, docId: string, role: 'VIEWER' | 'EDITOR') {
  const access = await requireDocRole(docId, userId(req), role);
  if (access.doc.type !== 'BOARD') throw badRequest('This document is not a board');
  return access;
}

function changed(docId: string, action: string, actorId: string, entityId?: string): void {
  emitToDoc(docId, 'board:changed', { docId, action, entityId, actorId });
}

/** Mounted at /documents/:id/board */
export const documentBoardRouter = Router({ mergeParams: true });
documentBoardRouter.use(requireAuth);

documentBoardRouter.get('/', async (req, res) => {
  const access = await boardAccess(req, param(req, 'id'), 'VIEWER');
  const columns = await prisma.boardColumn.findMany({
    where: { documentId: access.doc.id },
    orderBy: { position: 'asc' },
    include: { cards: { orderBy: { position: 'asc' } } },
  });
  const board: BoardDTO = {
    documentId: access.doc.id,
    columns: columns.map((c) => ({
      id: c.id,
      title: c.title,
      position: c.position,
      cards: c.cards.map(cardDTO),
    })),
  };
  res.json({ board, role: access.role });
});

documentBoardRouter.post('/columns', async (req, res) => {
  const access = await boardAccess(req, param(req, 'id'), 'EDITOR');
  const { title } = body(req, createColumnSchema);
  const last = await prisma.boardColumn.findFirst({
    where: { documentId: access.doc.id },
    orderBy: { position: 'desc' },
  });
  const column = await prisma.boardColumn.create({
    data: { documentId: access.doc.id, title, position: (last?.position ?? 0) + POSITION_STEP },
  });
  changed(access.doc.id, 'column.created', userId(req), column.id);
  res
    .status(201)
    .json({ column: { id: column.id, title: column.title, position: column.position, cards: [] } });
});

documentBoardRouter.post('/cards', async (req, res) => {
  const uid = userId(req);
  const access = await boardAccess(req, param(req, 'id'), 'EDITOR');
  const input = body(req, createCardSchema);
  const column = await prisma.boardColumn.findFirst({
    where: { id: input.columnId, documentId: access.doc.id },
  });
  if (!column) throw notFound('Column');
  const last = await prisma.boardCard.findFirst({
    where: { columnId: column.id },
    orderBy: { position: 'desc' },
  });
  const card = await prisma.boardCard.create({
    data: {
      documentId: access.doc.id,
      columnId: column.id,
      title: input.title,
      description: input.description ?? null,
      position: (last?.position ?? 0) + POSITION_STEP,
      createdById: uid,
      labels: [],
    },
  });
  await recordActivity({
    workspaceId: access.doc.workspaceId,
    actorId: uid,
    type: 'card.created',
    entityType: 'document',
    entityId: access.doc.id,
    data: { title: card.title, board: access.doc.title },
  });
  changed(access.doc.id, 'card.created', uid, card.id);
  res.status(201).json({ card: cardDTO(card) });
});

/** Mounted at /board */
export const boardRouter = Router();
boardRouter.use(requireAuth);

async function loadColumn(req: Request, role: 'EDITOR') {
  const column = await prisma.boardColumn.findUnique({ where: { id: param(req, 'colId') } });
  if (!column) throw notFound('Column');
  const access = await boardAccess(req, column.documentId, role);
  return { column, access };
}

async function loadCard(req: Request, role: 'EDITOR') {
  const card = await prisma.boardCard.findUnique({ where: { id: param(req, 'cardId') } });
  if (!card) throw notFound('Card');
  const access = await boardAccess(req, card.documentId, role);
  return { card, access };
}

boardRouter.patch('/columns/:colId', async (req, res) => {
  const { column, access } = await loadColumn(req, 'EDITOR');
  const input = body(req, updateColumnSchema);
  let position = column.position;
  if (input.beforeId !== undefined) {
    const sibs = await prisma.boardColumn.findMany({
      where: { documentId: access.doc.id, NOT: { id: column.id } },
      orderBy: { position: 'asc' },
      select: { id: true, position: true },
    });
    position = positionForInsert(sibs, input.beforeId).position;
  }
  const updated = await prisma.boardColumn.update({
    where: { id: column.id },
    data: { ...(input.title ? { title: input.title } : {}), position },
  });
  changed(access.doc.id, 'column.updated', userId(req), column.id);
  res.json({ column: { id: updated.id, title: updated.title, position: updated.position } });
});

boardRouter.delete('/columns/:colId', async (req, res) => {
  const { column, access } = await loadColumn(req, 'EDITOR');
  await prisma.boardColumn.delete({ where: { id: column.id } });
  changed(access.doc.id, 'column.deleted', userId(req), column.id);
  res.status(204).end();
});

async function renormalise(tx: Tx, columnId: string): Promise<void> {
  const cards = await tx.boardCard.findMany({
    where: { columnId },
    orderBy: { position: 'asc' },
    select: { id: true },
  });
  await Promise.all(
    cards.map((c, i) =>
      tx.boardCard.update({ where: { id: c.id }, data: { position: (i + 1) * POSITION_STEP } }),
    ),
  );
}

boardRouter.patch('/cards/:cardId', async (req, res) => {
  const uid = userId(req);
  const { card, access } = await loadCard(req, 'EDITOR');
  const input = body(req, updateCardSchema);

  if (input.assigneeId) {
    const member = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: access.doc.workspaceId, userId: input.assigneeId } },
    });
    if (!member) throw badRequest('Assignee must be a workspace member');
  }

  const updated = await prisma.$transaction(async (tx) => {
    let columnId = card.columnId;
    let position = card.position;
    let rebalance = false;
    if (input.columnId !== undefined || input.beforeId !== undefined) {
      columnId = input.columnId ?? card.columnId;
      const col = await tx.boardColumn.findFirst({ where: { id: columnId, documentId: access.doc.id } });
      if (!col) throw notFound('Column');
      const sibs = await tx.boardCard.findMany({
        where: { columnId, NOT: { id: card.id } },
        orderBy: { position: 'asc' },
        select: { id: true, position: true },
      });
      const r = positionForInsert(sibs, input.beforeId);
      position = r.position;
      rebalance = r.needsRebalance;
    }
    const u = await tx.boardCard.update({
      where: { id: card.id },
      data: {
        columnId,
        position,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.assigneeId !== undefined ? { assigneeId: input.assigneeId } : {}),
        ...(input.dueDate !== undefined ? { dueDate: input.dueDate ? new Date(input.dueDate) : null } : {}),
        ...(input.labels !== undefined ? { labels: input.labels } : {}),
      },
    });
    if (rebalance) await renormalise(tx, columnId);
    return rebalance ? tx.boardCard.findUniqueOrThrow({ where: { id: card.id } }) : u;
  });

  if (input.assigneeId && input.assigneeId !== card.assigneeId) {
    const actor = await prisma.user.findUnique({ where: { id: uid }, select: { name: true } });
    await notify({
      userIds: [input.assigneeId],
      actorId: uid,
      type: 'ACTIVITY',
      title: `${actor?.name ?? 'Someone'} assigned you “${updated.title}”`,
      body: `on ${access.doc.title}`,
      data: { documentId: access.doc.id, url: `/w/${access.doc.workspaceId}/d/${access.doc.id}` },
    });
  }
  if (input.columnId && input.columnId !== card.columnId) {
    await recordActivity({
      workspaceId: access.doc.workspaceId,
      actorId: uid,
      type: 'card.moved',
      entityType: 'document',
      entityId: access.doc.id,
      data: { title: updated.title, board: access.doc.title },
    });
  }
  changed(access.doc.id, 'card.updated', uid, card.id);
  res.json({ card: cardDTO(updated) });
});

boardRouter.delete('/cards/:cardId', async (req, res) => {
  const { card, access } = await loadCard(req, 'EDITOR');
  await prisma.boardCard.delete({ where: { id: card.id } });
  changed(access.doc.id, 'card.deleted', userId(req), card.id);
  res.status(204).end();
});
