import { hasWorkspaceRole, type WorkspaceRole } from '@syncspace/shared';
import { forbidden, notFound } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';

/** Membership lookup. Non-members get 404 so workspace IDs cannot be probed. */
export async function getMembershipRole(workspaceId: string, userId: string): Promise<WorkspaceRole | null> {
  const m = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });
  return m?.role ?? null;
}

export async function requireMember(
  workspaceId: string,
  userId: string,
  minRole: WorkspaceRole = 'GUEST',
): Promise<WorkspaceRole> {
  const role = await getMembershipRole(workspaceId, userId);
  if (!role) throw notFound('Workspace');
  if (!hasWorkspaceRole(role, minRole)) throw forbidden();
  return role;
}
