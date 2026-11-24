import { hasDocRole, maxDocRole, type DocRole, type WorkspaceRole } from '@syncspace/shared';
import { forbidden, notFound } from '../../lib/errors.js';
import { prisma, type Document } from '../../lib/prisma.js';

/**
 * Effective document role. Single source of truth for REST and socket authorization.
 * See ARCHITECTURE.md §3.
 */
export function computeDocRole(
  doc: Pick<Document, 'visibility' | 'createdById'>,
  userId: string,
  workspaceRole: WorkspaceRole | null,
  explicit: DocRole | null,
): DocRole | null {
  if (!workspaceRole) return null; // workspace isolation: non-members never get access
  if (workspaceRole === 'OWNER' || workspaceRole === 'ADMIN') return 'EDITOR';
  let base: DocRole | null = null;
  if (workspaceRole === 'MEMBER') {
    if (doc.visibility === 'WORKSPACE' || doc.createdById === userId) base = 'EDITOR';
  }
  return maxDocRole(base, explicit);
}

export interface DocAccess {
  doc: Document;
  role: DocRole;
  workspaceRole: WorkspaceRole;
}

export async function getDocAccess(
  docId: string,
  userId: string,
  opts: { includeDeleted?: boolean } = {},
): Promise<DocAccess | null> {
  const doc = await prisma.document.findUnique({
    where: { id: docId },
    include: {
      permissions: { where: { userId }, select: { role: true } },
      workspace: { select: { members: { where: { userId }, select: { role: true } } } },
    },
  });
  if (!doc) return null;
  const workspaceRole = doc.workspace.members[0]?.role ?? null;
  const role = computeDocRole(doc, userId, workspaceRole, doc.permissions[0]?.role ?? null);
  if (!role || !workspaceRole) return null;
  if (doc.deletedAt && !opts.includeDeleted) return null;
  const { permissions: _p, workspace: _w, ...plain } = doc;
  return { doc: plain, role, workspaceRole };
}

/** Throws 404 when the user cannot see the doc at all, 403 when the role is insufficient. */
export async function requireDocRole(
  docId: string,
  userId: string,
  required: DocRole,
  opts: { includeDeleted?: boolean } = {},
): Promise<DocAccess> {
  const access = await getDocAccess(docId, userId, opts);
  if (!access) throw notFound('Document');
  if (!hasDocRole(access.role, required)) throw forbidden();
  return access;
}

/** Structural changes (move, delete, sharing) additionally require a non-guest workspace role. */
export function requireStructuralRights(access: DocAccess): void {
  if (access.role !== 'EDITOR' || access.workspaceRole === 'GUEST') throw forbidden();
}
