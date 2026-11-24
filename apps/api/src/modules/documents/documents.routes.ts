import { Router } from 'express';
import {
  createDocumentSchema,
  moveDocumentSchema,
  searchQuerySchema,
  shareDocumentSchema,
  SOCKET_ROOMS,
  updateDocumentSchema,
  type DocumentPermissionDTO,
  type SearchResultDTO,
} from '@syncspace/shared';
import { audit, recordActivity } from '../../lib/audit.js';
import { AppError, badRequest, notFound } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { storage } from '../../lib/storage.js';
import { requireAuth, userId } from '../../middleware/auth.js';
import { inviteLimiter } from '../../middleware/rateLimit.js';
import { body, param, query } from '../../middleware/validate.js';
import { emitToDoc, emitToUser, emitToWorkspace, removeUserFromRoom } from '../../realtime/emitter.js';
import { collab } from '../../realtime/yjs/manager.js';
import { notify } from '../notifications/notifications.service.js';
import { publicUserSelect, toPublicUser } from '../users/dto.js';
import { requireMember } from '../workspaces/access.js';
import { computeDocRole, requireDocRole, requireStructuralRights } from './access.js';
import * as docs from './documents.service.js';

/** Mounted at /workspaces/:wid */
export const workspaceDocumentsRouter = Router({ mergeParams: true });
workspaceDocumentsRouter.use(requireAuth);

workspaceDocumentsRouter.get('/documents', async (req, res) => {
  const trash = req.query.trash === '1' || req.query.trash === 'true';
  res.json({ documents: await docs.listAccessibleDocuments(param(req, 'wid'), userId(req), { trash }) });
});

workspaceDocumentsRouter.post('/documents', async (req, res) => {
  const doc = await docs.createDocument(param(req, 'wid'), userId(req), body(req, createDocumentSchema));
  res.status(201).json({ document: doc });
});

/**
 * Full-text search (Postgres tsvector, 'simple' config) plus title prefix match; results are then
 * filtered by the same access rules as everything else.
 */
workspaceDocumentsRouter.get('/search', async (req, res) => {
  const wid = param(req, 'wid');
  const uid = userId(req);
  const workspaceRole = await requireMember(wid, uid);
  const { q, limit } = query(req, searchQuerySchema);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await prisma.$queryRaw<
    {
      id: string;
      title: string;
      type: 'PAGE' | 'WHITEBOARD' | 'BOARD';
      icon: string | null;
      visibility: 'WORKSPACE' | 'PRIVATE';
      createdById: string | null;
      updatedAt: Date;
      snippet: string | null;
      rank: number;
    }[]
  >`
    SELECT d.id, d.title, d.type, d.icon, d.visibility, d."createdById", d."updatedAt",
      ts_headline('simple', d."searchText", plainto_tsquery('simple', ${q}),
        'MaxFragments=1,MaxWords=18,MinWords=6,StartSel=<<,StopSel=>>') AS snippet,
      (ts_rank(to_tsvector('simple', coalesce(d.title, '') || ' ' || coalesce(d."searchText", '')),
        plainto_tsquery('simple', ${q})) + CASE WHEN d.title ILIKE ${like} THEN 1 ELSE 0 END)::float AS rank
    FROM "Document" d
    WHERE d."workspaceId" = ${wid}::uuid AND d."deletedAt" IS NULL AND (
      to_tsvector('simple', coalesce(d.title, '') || ' ' || coalesce(d."searchText", '')) @@ plainto_tsquery('simple', ${q})
      OR d.title ILIKE ${like} OR d."searchText" ILIKE ${like}
    )
    ORDER BY rank DESC, d."updatedAt" DESC
    LIMIT ${limit * 3}`;
  const perms = await prisma.documentPermission.findMany({
    where: { userId: uid, documentId: { in: rows.map((r) => r.id) } },
    select: { documentId: true, role: true },
  });
  const explicit = new Map(perms.map((p) => [p.documentId, p.role]));
  const results: SearchResultDTO[] = rows
    .filter((r) => computeDocRole(r, uid, workspaceRole, explicit.get(r.id) ?? null))
    .slice(0, limit)
    .map((r) => ({
      id: r.id,
      title: r.title,
      type: r.type,
      icon: r.icon,
      snippet: r.snippet && r.snippet.includes('<<') ? r.snippet : null,
      updatedAt: r.updatedAt.toISOString(),
    }));
  res.json({ results });
});

/** Mounted at /documents */
export const documentsRouter = Router();
documentsRouter.use(requireAuth);

documentsRouter.get('/:id', async (req, res) => {
  const access = await requireDocRole(param(req, 'id'), userId(req), 'VIEWER', { includeDeleted: true });
  const createdBy = access.doc.createdById
    ? await prisma.user.findUnique({ where: { id: access.doc.createdById }, select: publicUserSelect })
    : null;
  res.json({
    document: { ...docs.toDocumentDTO(access.doc, access.role), createdBy: toPublicUser(createdBy) },
  });
});

documentsRouter.patch('/:id', async (req, res) => {
  const uid = userId(req);
  const access = await requireDocRole(param(req, 'id'), uid, 'EDITOR');
  const input = body(req, updateDocumentSchema);
  if (input.visibility && input.visibility !== access.doc.visibility) requireStructuralRights(access);
  const updated = await prisma.document.update({
    where: { id: access.doc.id },
    data: { ...input, ...(input.title !== undefined ? { title: input.title || 'Untitled' } : {}) },
  });
  emitToDoc(updated.id, 'document:changed', { docId: updated.id, title: updated.title, icon: updated.icon });
  emitToWorkspace(updated.workspaceId, 'tree:changed', {
    workspaceId: updated.workspaceId,
    documentId: updated.id,
    action: 'updated',
  });
  if (input.visibility) {
    // Visibility changes can revoke access for whole groups: make every live client re-check.
    emitToDoc(updated.id, 'doc:access-changed', { docId: updated.id });
    await audit('document.visibility_changed', {
      userId: uid,
      req,
      data: { documentId: updated.id, visibility: input.visibility },
    });
  }
  if (input.title !== undefined && input.title !== access.doc.title) {
    await recordActivity({
      workspaceId: updated.workspaceId,
      actorId: uid,
      type: 'document.renamed',
      entityType: 'document',
      entityId: updated.id,
      data: { from: access.doc.title, to: updated.title },
    });
  }
  res.json({ document: docs.toDocumentDTO(updated, access.role) });
});

documentsRouter.post('/:id/move', async (req, res) => {
  const uid = userId(req);
  const access = await requireDocRole(param(req, 'id'), uid, 'EDITOR');
  requireStructuralRights(access);
  const { parentId, beforeId } = body(req, moveDocumentSchema);
  const moved = await docs.moveDocument(access.doc, uid, access.workspaceRole, parentId, beforeId);
  res.json({ document: docs.toDocumentDTO(moved, access.role) });
});

documentsRouter.delete('/:id', async (req, res) => {
  const uid = userId(req);
  const access = await requireDocRole(param(req, 'id'), uid, 'EDITOR');
  requireStructuralRights(access);
  await docs.trashDocument(access.doc, uid);
  res.status(204).end();
});

documentsRouter.post('/:id/restore', async (req, res) => {
  const uid = userId(req);
  const access = await requireDocRole(param(req, 'id'), uid, 'EDITOR', { includeDeleted: true });
  requireStructuralRights(access);
  await docs.restoreDocument(access.doc, uid);
  res.json({ ok: true });
});

documentsRouter.delete('/:id/permanent', async (req, res) => {
  const uid = userId(req);
  const access = await requireDocRole(param(req, 'id'), uid, 'EDITOR', { includeDeleted: true });
  requireStructuralRights(access);
  if (!access.doc.deletedAt) throw badRequest('Move the document to trash first');
  const ids = await prisma.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE tree AS (
      SELECT id FROM "Document" WHERE id = ${access.doc.id}::uuid
      UNION ALL SELECT d.id FROM "Document" d JOIN tree t ON d."parentId" = t.id)
    SELECT id FROM tree`;
  const attachments = await prisma.attachment.findMany({
    where: { documentId: { in: ids.map((r) => r.id) } },
    select: { id: true, storageKey: true },
  });
  for (const { id } of ids) collab.evict(id);
  await prisma.$transaction([
    prisma.attachment.deleteMany({ where: { id: { in: attachments.map((a) => a.id) } } }),
    prisma.document.delete({ where: { id: access.doc.id } }),
  ]);
  await Promise.allSettled(attachments.map((a) => storage.delete(a.storageKey)));
  await audit('document.purged', {
    userId: uid,
    req,
    data: { documentId: access.doc.id, title: access.doc.title, count: ids.length },
  });
  emitToWorkspace(access.doc.workspaceId, 'tree:changed', {
    workspaceId: access.doc.workspaceId,
    documentId: access.doc.id,
    action: 'purged',
  });
  res.status(204).end();
});

// ---------- Sharing ----------
documentsRouter.get('/:id/permissions', async (req, res) => {
  const access = await requireDocRole(param(req, 'id'), userId(req), 'VIEWER');
  const perms = await prisma.documentPermission.findMany({
    where: { documentId: access.doc.id },
    include: { user: { select: publicUserSelect } },
    orderBy: { createdAt: 'asc' },
  });
  const dto: DocumentPermissionDTO[] = perms.map((p) => ({
    userId: p.userId,
    role: p.role,
    user: toPublicUser(p.user),
  }));
  res.json({ permissions: dto, visibility: access.doc.visibility });
});

documentsRouter.post('/:id/permissions', inviteLimiter, async (req, res) => {
  const uid = userId(req);
  const access = await requireDocRole(param(req, 'id'), uid, 'EDITOR');
  requireStructuralRights(access);
  const { email, role } = body(req, shareDocumentSchema);
  const target = await prisma.user.findUnique({ where: { email } });
  if (!target)
    throw new AppError(
      404,
      'USER_NOT_FOUND',
      'No SyncSpace account uses that email — invite them to the workspace first',
    );
  if (target.id === uid) throw badRequest('You already have access');
  const wid = access.doc.workspaceId;

  await prisma.$transaction(async (tx) => {
    const membership = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: wid, userId: target.id } },
    });
    // Sharing with an outsider makes them a GUEST: they see only what is explicitly shared.
    if (!membership)
      await tx.workspaceMember.create({ data: { workspaceId: wid, userId: target.id, role: 'GUEST' } });
    await tx.documentPermission.upsert({
      where: { documentId_userId: { documentId: access.doc.id, userId: target.id } },
      create: { documentId: access.doc.id, userId: target.id, role, grantedById: uid },
      update: { role, grantedById: uid },
    });
  });
  const actor = await prisma.user.findUniqueOrThrow({ where: { id: uid }, select: { name: true } });
  await notify({
    userIds: [target.id],
    actorId: uid,
    type: 'SHARE',
    title: `${actor.name} shared “${access.doc.title}” with you`,
    body: `You can ${role === 'EDITOR' ? 'edit' : role === 'COMMENTER' ? 'comment on' : 'view'} this document.`,
    data: { documentId: access.doc.id, workspaceId: wid, url: `/w/${wid}/d/${access.doc.id}` },
  });
  await audit('document.shared', {
    userId: uid,
    req,
    data: { documentId: access.doc.id, target: target.id, role },
  });
  emitToUser(target.id, 'doc:access-changed', { docId: access.doc.id });
  emitToUser(target.id, 'workspace:changed', { workspaceId: wid, action: 'shared' });
  emitToWorkspace(wid, 'tree:changed', { workspaceId: wid, documentId: access.doc.id, action: 'updated' });
  res.status(201).json({ permission: { userId: target.id, role, user: toPublicUser(target) } });
});

documentsRouter.delete('/:id/permissions/:uid', async (req, res) => {
  const uid = userId(req);
  const access = await requireDocRole(param(req, 'id'), uid, 'EDITOR');
  const target = param(req, 'uid');
  if (target !== uid) requireStructuralRights(access);
  const r = await prisma.documentPermission.deleteMany({
    where: { documentId: access.doc.id, userId: target },
  });
  if (r.count === 0) throw notFound('Permission');
  await audit('document.unshared', { userId: uid, req, data: { documentId: access.doc.id, target } });
  // Remove live sockets from the room on every instance; the client re-joins if it still has access.
  removeUserFromRoom(target, SOCKET_ROOMS.doc(access.doc.id));
  emitToUser(target, 'doc:access-changed', { docId: access.doc.id });
  res.status(204).end();
});
