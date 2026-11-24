import {
  hasDocRole,
  positionForInsert,
  POSITION_STEP,
  type CreateDocumentInput,
  type DocRole,
  type DocumentDTO,
} from '@syncspace/shared';
import { recordActivity } from '../../lib/audit.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { prisma, type Document, type Tx } from '../../lib/prisma.js';
import { emitToWorkspace } from '../../realtime/emitter.js';
import { requireMember } from '../workspaces/access.js';
import { computeDocRole } from './access.js';

export function toDocumentDTO(d: Document, role: DocRole): DocumentDTO {
  return {
    id: d.id,
    workspaceId: d.workspaceId,
    parentId: d.parentId,
    type: d.type,
    title: d.title,
    icon: d.icon,
    position: d.position,
    visibility: d.visibility,
    createdById: d.createdById,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    deletedAt: d.deletedAt?.toISOString() ?? null,
    role,
  };
}

/** Every document in the workspace the user may see, with their effective role (one query for perms). */
export async function listAccessibleDocuments(
  workspaceId: string,
  userId: string,
  opts: { trash?: boolean } = {},
): Promise<DocumentDTO[]> {
  const workspaceRole = await requireMember(workspaceId, userId);
  const [docs, perms] = await Promise.all([
    prisma.document.findMany({
      where: { workspaceId, deletedAt: opts.trash ? { not: null } : null },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.documentPermission.findMany({
      where: { userId, document: { workspaceId } },
      select: { documentId: true, role: true },
    }),
  ]);
  const explicit = new Map(perms.map((p) => [p.documentId, p.role]));
  const out: DocumentDTO[] = [];
  for (const d of docs) {
    const role = computeDocRole(d, userId, workspaceRole, explicit.get(d.id) ?? null);
    if (!role) continue;
    if (opts.trash && !hasDocRole(role, 'EDITOR')) continue;
    out.push(toDocumentDTO(d, role));
  }
  return out;
}

async function siblings(tx: Tx, workspaceId: string, parentId: string | null, excludeId?: string) {
  return tx.document.findMany({
    where: { workspaceId, parentId, deletedAt: null, ...(excludeId ? { NOT: { id: excludeId } } : {}) },
    select: { id: true, position: true },
    orderBy: { position: 'asc' },
  });
}

async function rebalance(tx: Tx, workspaceId: string, parentId: string | null): Promise<void> {
  const list = await siblings(tx, workspaceId, parentId);
  await Promise.all(
    list.map((s, i) =>
      tx.document.update({ where: { id: s.id }, data: { position: (i + 1) * POSITION_STEP } }),
    ),
  );
}

export async function createDocument(workspaceId: string, userId: string, input: CreateDocumentInput) {
  const workspaceRole = await requireMember(workspaceId, userId);
  let visibility = input.visibility;
  if (input.parentId) {
    const parent = await prisma.document.findFirst({
      where: { id: input.parentId, workspaceId, deletedAt: null },
      include: { permissions: { where: { userId }, select: { role: true } } },
    });
    if (!parent) throw notFound('Parent document');
    const parentRole = computeDocRole(parent, userId, workspaceRole, parent.permissions[0]?.role ?? null);
    if (!hasDocRole(parentRole, 'EDITOR')) throw forbidden('You cannot add pages here');
    // Children of private pages are private too (otherwise nesting would leak them).
    if (parent.visibility === 'PRIVATE') visibility = 'PRIVATE';
  } else if (workspaceRole === 'GUEST') {
    throw forbidden('Guests can only work inside documents shared with them');
  }

  const doc = await prisma.$transaction(async (tx) => {
    const sibs = await siblings(tx, workspaceId, input.parentId ?? null);
    const { position } = positionForInsert(sibs, null);
    const d = await tx.document.create({
      data: {
        workspaceId,
        parentId: input.parentId ?? null,
        type: input.type,
        title: input.title || 'Untitled',
        icon: input.icon ?? null,
        visibility,
        position,
        createdById: userId,
      },
    });
    if (d.type === 'BOARD') {
      await tx.boardColumn.createMany({
        data: ['To do', 'In progress', 'Done'].map((title, i) => ({
          documentId: d.id,
          title,
          position: (i + 1) * POSITION_STEP,
        })),
      });
    }
    // A guest who creates a sub-page of a shared doc needs an explicit grant to keep seeing it.
    if (workspaceRole === 'GUEST') {
      await tx.documentPermission.create({
        data: { documentId: d.id, userId, role: 'EDITOR', grantedById: userId },
      });
    }
    await recordActivity(
      {
        workspaceId,
        actorId: userId,
        type: 'document.created',
        entityType: 'document',
        entityId: d.id,
        data: { title: d.title, docType: d.type },
      },
      tx,
    );
    return d;
  });
  emitToWorkspace(workspaceId, 'tree:changed', { workspaceId, documentId: doc.id, action: 'created' });
  return toDocumentDTO(doc, 'EDITOR');
}

async function assertNotDescendant(tx: Tx, docId: string, newParentId: string | null): Promise<void> {
  let current = newParentId;
  const seen = new Set<string>();
  while (current) {
    if (current === docId) throw badRequest('A document cannot be moved inside itself');
    if (seen.has(current)) break;
    seen.add(current);
    const p = await tx.document.findUnique({ where: { id: current }, select: { parentId: true } });
    current = p?.parentId ?? null;
  }
}

export async function moveDocument(
  doc: Document,
  userId: string,
  workspaceRole: string,
  parentId: string | null,
  beforeId: string | null | undefined,
): Promise<Document> {
  if (parentId) {
    const parent = await prisma.document.findFirst({
      where: { id: parentId, workspaceId: doc.workspaceId, deletedAt: null },
      include: { permissions: { where: { userId }, select: { role: true } } },
    });
    if (!parent) throw notFound('Target parent');
    const role = computeDocRole(parent, userId, workspaceRole as never, parent.permissions[0]?.role ?? null);
    if (!hasDocRole(role, 'EDITOR')) throw forbidden('You cannot move pages there');
  }
  const moved = await prisma.$transaction(async (tx) => {
    await assertNotDescendant(tx, doc.id, parentId);
    const sibs = await siblings(tx, doc.workspaceId, parentId, doc.id);
    const { position, needsRebalance } = positionForInsert(sibs, beforeId);
    const updated = await tx.document.update({ where: { id: doc.id }, data: { parentId, position } });
    if (needsRebalance) await rebalance(tx, doc.workspaceId, parentId);
    return updated;
  });
  emitToWorkspace(doc.workspaceId, 'tree:changed', {
    workspaceId: doc.workspaceId,
    documentId: doc.id,
    action: 'moved',
  });
  return moved;
}

async function descendantIds(rootId: string, includeDeleted: boolean): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE tree AS (
      SELECT id FROM "Document" WHERE id = ${rootId}::uuid
      UNION ALL
      SELECT d.id FROM "Document" d JOIN tree t ON d."parentId" = t.id
      WHERE ${includeDeleted} OR d."deletedAt" IS NULL
    )
    SELECT id FROM tree`;
  return rows.map((r) => r.id);
}

export async function trashDocument(doc: Document, userId: string): Promise<void> {
  const ids = await descendantIds(doc.id, false);
  const now = new Date();
  await prisma.document.updateMany({ where: { id: { in: ids } }, data: { deletedAt: now } });
  await recordActivity({
    workspaceId: doc.workspaceId,
    actorId: userId,
    type: 'document.trashed',
    entityType: 'document',
    entityId: doc.id,
    data: { title: doc.title, count: ids.length },
  });
  emitToWorkspace(doc.workspaceId, 'tree:changed', {
    workspaceId: doc.workspaceId,
    documentId: doc.id,
    action: 'deleted',
  });
}

export async function restoreDocument(doc: Document, userId: string): Promise<void> {
  if (!doc.deletedAt) return;
  const ids = await descendantIds(doc.id, true);
  await prisma.$transaction(async (tx) => {
    // Restore the subtree that was trashed together with this document.
    await tx.document.updateMany({
      where: { id: { in: ids }, deletedAt: doc.deletedAt },
      data: { deletedAt: null },
    });
    if (doc.parentId) {
      const parent = await tx.document.findUnique({
        where: { id: doc.parentId },
        select: { deletedAt: true },
      });
      if (!parent || parent.deletedAt) {
        const sibs = await siblings(tx, doc.workspaceId, null, doc.id);
        await tx.document.update({
          where: { id: doc.id },
          data: { parentId: null, position: positionForInsert(sibs, null).position },
        });
      }
    }
  });
  await recordActivity({
    workspaceId: doc.workspaceId,
    actorId: userId,
    type: 'document.restored',
    entityType: 'document',
    entityId: doc.id,
    data: { title: doc.title },
  });
  emitToWorkspace(doc.workspaceId, 'tree:changed', {
    workspaceId: doc.workspaceId,
    documentId: doc.id,
    action: 'restored',
  });
}
