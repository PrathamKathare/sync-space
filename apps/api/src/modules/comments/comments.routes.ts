import { Router, type Request } from 'express';
import { createCommentSchema, updateCommentSchema, type CommentDTO } from '@syncspace/shared';
import { recordActivity } from '../../lib/audit.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { prisma, type Prisma } from '../../lib/prisma.js';
import { requireAuth, userId } from '../../middleware/auth.js';
import { body, param } from '../../middleware/validate.js';
import { emitToDoc } from '../../realtime/emitter.js';
import { computeDocRole, getDocAccess, requireDocRole } from '../documents/access.js';
import { notify } from '../notifications/notifications.service.js';
import { publicUserSelect, toPublicUser } from '../users/dto.js';

const include = {
  author: { select: publicUserSelect },
} as const;
type Row = Prisma.CommentGetPayload<{ include: typeof include }>;

function toDTO(c: Row, resolvedBy: Map<string, Row['author']>): CommentDTO {
  return {
    id: c.id,
    documentId: c.documentId,
    parentId: c.parentId,
    body: c.deletedAt ? '' : c.body,
    anchorText: c.anchorText,
    mentionIds: c.mentionIds,
    author: toPublicUser(c.author),
    resolvedAt: c.resolvedAt?.toISOString() ?? null,
    resolvedBy: c.resolvedById ? toPublicUser(resolvedBy.get(c.resolvedById) ?? null) : null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

/** Mounted at /documents/:id/comments */
export const documentCommentsRouter = Router({ mergeParams: true });
documentCommentsRouter.use(requireAuth);

documentCommentsRouter.get('/', async (req, res) => {
  const access = await requireDocRole(param(req, 'id'), userId(req), 'VIEWER');
  const rows = await prisma.comment.findMany({
    where: { documentId: access.doc.id, deletedAt: null },
    include,
    orderBy: { createdAt: 'asc' },
  });
  const resolverIds = [...new Set(rows.map((r) => r.resolvedById).filter((x): x is string => Boolean(x)))];
  const resolvers = await prisma.user.findMany({
    where: { id: { in: resolverIds } },
    select: publicUserSelect,
  });
  const resolvedBy = new Map(resolvers.map((u) => [u.id, u]));
  const threads: CommentDTO[] = [];
  const byId = new Map<string, CommentDTO>();
  for (const r of rows) byId.set(r.id, { ...toDTO(r, resolvedBy), replies: [] });
  for (const r of rows) {
    const dto = byId.get(r.id)!;
    if (r.parentId && byId.has(r.parentId)) byId.get(r.parentId)!.replies!.push(dto);
    else if (!r.parentId) threads.push(dto);
  }
  res.json({ comments: threads });
});

documentCommentsRouter.post('/', async (req, res) => {
  const uid = userId(req);
  const access = await requireDocRole(param(req, 'id'), uid, 'COMMENTER');
  const input = body(req, createCommentSchema);
  let parent: { id: string; authorId: string | null; parentId: string | null } | null = null;
  if (input.parentId) {
    parent = await prisma.comment.findFirst({
      where: { id: input.parentId, documentId: access.doc.id, deletedAt: null },
      select: { id: true, authorId: true, parentId: true },
    });
    if (!parent) throw notFound('Parent comment');
    if (parent.parentId) throw badRequest('Replies cannot be nested further');
  }

  // Mentions: only users who can actually see this document are notified.
  let mentionIds: string[] = [];
  if (input.mentionIds.length) {
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId: access.doc.workspaceId, userId: { in: input.mentionIds } },
      select: { userId: true, role: true },
    });
    const perms = await prisma.documentPermission.findMany({
      where: { documentId: access.doc.id, userId: { in: input.mentionIds } },
      select: { userId: true, role: true },
    });
    const explicit = new Map(perms.map((p) => [p.userId, p.role]));
    mentionIds = members
      .filter((m) => computeDocRole(access.doc, m.userId, m.role, explicit.get(m.userId) ?? null))
      .map((m) => m.userId);
  }

  const comment = await prisma.comment.create({
    data: {
      documentId: access.doc.id,
      authorId: uid,
      parentId: parent?.id ?? null,
      body: input.body,
      anchorText: parent ? null : (input.anchorText ?? null),
      mentionIds,
    },
    include,
  });
  const actorName = comment.author?.name ?? 'Someone';
  const url = `/w/${access.doc.workspaceId}/d/${access.doc.id}?comment=${parent?.id ?? comment.id}`;
  const snippet = input.body.length > 140 ? `${input.body.slice(0, 137)}…` : input.body;

  if (mentionIds.length) {
    await notify({
      userIds: mentionIds,
      actorId: uid,
      type: 'MENTION',
      title: `${actorName} mentioned you in “${access.doc.title}”`,
      body: snippet,
      data: { documentId: access.doc.id, commentId: comment.id, url },
    });
  }
  const mentioned = new Set(mentionIds);
  if (parent) {
    // Notify everyone in the thread (root author + previous repliers).
    const participants = await prisma.comment.findMany({
      where: { OR: [{ id: parent.id }, { parentId: parent.id }], deletedAt: null },
      select: { authorId: true },
    });
    const ids = participants
      .map((p) => p.authorId)
      .filter((x): x is string => Boolean(x) && !mentioned.has(x!));
    await notify({
      userIds: ids,
      actorId: uid,
      type: 'REPLY',
      title: `${actorName} replied on “${access.doc.title}”`,
      body: snippet,
      data: { documentId: access.doc.id, commentId: comment.id, url },
    });
  } else if (access.doc.createdById && !mentioned.has(access.doc.createdById)) {
    const ownerAccess = await getDocAccess(access.doc.id, access.doc.createdById);
    if (ownerAccess) {
      await notify({
        userIds: [access.doc.createdById],
        actorId: uid,
        type: 'COMMENT',
        title: `${actorName} commented on “${access.doc.title}”`,
        body: snippet,
        data: { documentId: access.doc.id, commentId: comment.id, url },
      });
    }
  }
  await recordActivity({
    workspaceId: access.doc.workspaceId,
    actorId: uid,
    type: parent ? 'comment.replied' : 'comment.created',
    entityType: 'document',
    entityId: access.doc.id,
    data: { title: access.doc.title, commentId: comment.id },
  });
  emitToDoc(access.doc.id, 'comment:changed', {
    docId: access.doc.id,
    commentId: comment.id,
    action: 'created',
  });
  res.status(201).json({ comment: toDTO(comment, new Map()) });
});

/** Mounted at /comments */
export const commentsRouter = Router();
commentsRouter.use(requireAuth);

async function loadComment(id: string, uid: string) {
  const comment = await prisma.comment.findFirst({ where: { id, deletedAt: null }, include });
  if (!comment) throw notFound('Comment');
  const access = await getDocAccess(comment.documentId, uid);
  if (!access) throw notFound('Comment');
  return { comment, access };
}

commentsRouter.patch('/:cid', async (req, res) => {
  const uid = userId(req);
  const { comment } = await loadComment(param(req, 'cid'), uid);
  if (comment.authorId !== uid) throw forbidden('You can only edit your own comments');
  const { body: text } = body(req, updateCommentSchema);
  const updated = await prisma.comment.update({ where: { id: comment.id }, data: { body: text }, include });
  emitToDoc(comment.documentId, 'comment:changed', {
    docId: comment.documentId,
    commentId: comment.id,
    action: 'updated',
  });
  res.json({ comment: toDTO(updated, new Map()) });
});

commentsRouter.delete('/:cid', async (req, res) => {
  const uid = userId(req);
  const { comment, access } = await loadComment(param(req, 'cid'), uid);
  // Authors may delete their own; editors who are workspace admins may moderate.
  const canModerate = access.workspaceRole === 'OWNER' || access.workspaceRole === 'ADMIN';
  if (comment.authorId !== uid && !canModerate) throw forbidden();
  await prisma.comment.updateMany({
    where: { OR: [{ id: comment.id }, { parentId: comment.id }] },
    data: { deletedAt: new Date() },
  });
  emitToDoc(comment.documentId, 'comment:changed', {
    docId: comment.documentId,
    commentId: comment.id,
    action: 'deleted',
  });
  res.status(204).end();
});

async function setResolved(req: Request, resolved: boolean) {
  const uid = userId(req);
  const { comment, access } = await loadComment(param(req, 'cid'), uid);
  if (comment.parentId) throw badRequest('Only threads can be resolved');
  if (access.role === 'VIEWER') throw forbidden();
  await prisma.comment.update({
    where: { id: comment.id },
    data: resolved ? { resolvedAt: new Date(), resolvedById: uid } : { resolvedAt: null, resolvedById: null },
  });
  emitToDoc(comment.documentId, 'comment:changed', {
    docId: comment.documentId,
    commentId: comment.id,
    action: resolved ? 'resolved' : 'reopened',
  });
}

commentsRouter.post('/:cid/resolve', async (req, res) => {
  await setResolved(req, true);
  res.json({ ok: true });
});

commentsRouter.post('/:cid/reopen', async (req, res) => {
  await setResolved(req, false);
  res.json({ ok: true });
});
