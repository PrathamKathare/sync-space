import { Router } from 'express';
import {
  createWorkspaceSchema,
  hasWorkspaceRole,
  transferOwnershipSchema,
  updateMemberSchema,
  updateWorkspaceSchema,
  type MemberDTO,
  type WorkspaceDTO,
} from '@syncspace/shared';
import { audit, recordActivity } from '../../lib/audit.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { prisma, type Workspace, type WorkspaceRole } from '../../lib/prisma.js';
import { requireAuth, userId } from '../../middleware/auth.js';
import { body, param } from '../../middleware/validate.js';
import { emitToUser, emitToWorkspace, removeUserFromRoom } from '../../realtime/emitter.js';
import { SOCKET_ROOMS } from '@syncspace/shared';
import { publicUserSelect, toPublicUser } from '../users/dto.js';
import { requireMember } from './access.js';
import { seedWorkspaceContent } from './starter.js';

export const workspacesRouter = Router();
workspacesRouter.use(requireAuth);

function toDTO(w: Workspace, role: WorkspaceRole, memberCount?: number): WorkspaceDTO {
  return {
    id: w.id,
    name: w.name,
    description: w.description,
    icon: w.icon,
    role,
    memberCount,
    createdAt: w.createdAt.toISOString(),
  };
}

workspacesRouter.get('/', async (req, res) => {
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId: userId(req) },
    include: { workspace: { include: { _count: { select: { members: true } } } } },
    orderBy: { joinedAt: 'asc' },
  });
  res.json({
    workspaces: memberships.map((m) => toDTO(m.workspace, m.role, m.workspace._count.members)),
  });
});

workspacesRouter.post('/', async (req, res) => {
  const input = body(req, createWorkspaceSchema);
  const uid = userId(req);
  const ws = await prisma.$transaction(async (tx) => {
    const w = await tx.workspace.create({
      data: { name: input.name, description: input.description ?? null, icon: input.icon ?? null },
    });
    await tx.workspaceMember.create({ data: { workspaceId: w.id, userId: uid, role: 'OWNER' } });
    await seedWorkspaceContent(tx, w.id, uid);
    await recordActivity(
      {
        workspaceId: w.id,
        actorId: uid,
        type: 'workspace.created',
        entityType: 'workspace',
        entityId: w.id,
        data: { name: w.name },
      },
      tx,
    );
    return w;
  });
  res.status(201).json({ workspace: toDTO(ws, 'OWNER', 1) });
});

workspacesRouter.get('/:wid', async (req, res) => {
  const wid = param(req, 'wid');
  const role = await requireMember(wid, userId(req));
  const ws = await prisma.workspace.findUniqueOrThrow({
    where: { id: wid },
    include: { _count: { select: { members: true } } },
  });
  res.json({ workspace: toDTO(ws, role, ws._count.members) });
});

workspacesRouter.patch('/:wid', async (req, res) => {
  const wid = param(req, 'wid');
  const role = await requireMember(wid, userId(req), 'ADMIN');
  const input = body(req, updateWorkspaceSchema);
  const ws = await prisma.workspace.update({ where: { id: wid }, data: input });
  await recordActivity({
    workspaceId: wid,
    actorId: userId(req),
    type: 'workspace.updated',
    entityType: 'workspace',
    entityId: wid,
    data: input,
  });
  emitToWorkspace(wid, 'workspace:changed', { workspaceId: wid, action: 'updated' });
  res.json({ workspace: toDTO(ws, role) });
});

workspacesRouter.delete('/:wid', async (req, res) => {
  const wid = param(req, 'wid');
  await requireMember(wid, userId(req), 'OWNER');
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: wid },
    select: { userId: true },
  });
  await prisma.workspace.delete({ where: { id: wid } });
  await audit('workspace.deleted', { userId: userId(req), req, data: { workspaceId: wid } });
  for (const m of members) emitToUser(m.userId, 'workspace:changed', { workspaceId: wid, action: 'deleted' });
  res.status(204).end();
});

// ---------- Members ----------
workspacesRouter.get('/:wid/members', async (req, res) => {
  const wid = param(req, 'wid');
  await requireMember(wid, userId(req));
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: wid },
    include: { user: { select: { ...publicUserSelect, lastSeenAt: true } } },
    orderBy: { joinedAt: 'asc' },
  });
  const dto: MemberDTO[] = members.map((m) => ({
    userId: m.userId,
    role: m.role,
    joinedAt: m.joinedAt.toISOString(),
    user: { ...toPublicUser(m.user), lastSeenAt: m.user.lastSeenAt?.toISOString() ?? null },
  }));
  res.json({ members: dto });
});

workspacesRouter.patch('/:wid/members/:uid', async (req, res) => {
  const wid = param(req, 'wid');
  const target = param(req, 'uid');
  const actor = userId(req);
  const actorRole = await requireMember(wid, actor, 'ADMIN');
  const { role } = body(req, updateMemberSchema);
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: wid, userId: target } },
  });
  if (!member) throw notFound('Member');
  if (member.role === 'OWNER') throw forbidden('The owner role can only change by transferring ownership');
  // Admins cannot promote to admin or demote other admins; only the owner can.
  if (actorRole !== 'OWNER' && (member.role === 'ADMIN' || role === 'ADMIN')) throw forbidden();
  await prisma.workspaceMember.update({ where: { id: member.id }, data: { role } });
  await audit('workspace.member_role_changed', {
    userId: actor,
    req,
    data: { workspaceId: wid, target, from: member.role, to: role },
  });
  emitToWorkspace(wid, 'workspace:changed', { workspaceId: wid, action: 'members' });
  emitToUser(target, 'workspace:changed', { workspaceId: wid, action: 'role' });
  res.json({ ok: true });
});

async function removeMember(wid: string, target: string): Promise<void> {
  await prisma.$transaction([
    prisma.documentPermission.deleteMany({ where: { userId: target, document: { workspaceId: wid } } }),
    prisma.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId: wid, userId: target } } }),
  ]);
  // Kick live sockets out of the workspace room and all of its document rooms.
  removeUserFromRoom(target, SOCKET_ROOMS.workspace(wid));
  const docs = await prisma.document.findMany({ where: { workspaceId: wid }, select: { id: true } });
  for (const d of docs) removeUserFromRoom(target, SOCKET_ROOMS.doc(d.id));
  emitToUser(target, 'workspace:changed', { workspaceId: wid, action: 'removed' });
  emitToWorkspace(wid, 'workspace:changed', { workspaceId: wid, action: 'members' });
}

workspacesRouter.delete('/:wid/members/:uid', async (req, res) => {
  const wid = param(req, 'wid');
  const target = param(req, 'uid');
  const actor = userId(req);
  const actorRole = await requireMember(wid, actor, 'ADMIN');
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: wid, userId: target } },
  });
  if (!member) throw notFound('Member');
  if (member.role === 'OWNER') throw forbidden('The owner cannot be removed');
  if (member.role === 'ADMIN' && actorRole !== 'OWNER') throw forbidden();
  await removeMember(wid, target);
  await audit('workspace.member_removed', { userId: actor, req, data: { workspaceId: wid, target } });
  await recordActivity({
    workspaceId: wid,
    actorId: actor,
    type: 'member.removed',
    entityType: 'user',
    entityId: target,
  });
  res.status(204).end();
});

workspacesRouter.post('/:wid/leave', async (req, res) => {
  const wid = param(req, 'wid');
  const uid = userId(req);
  const role = await requireMember(wid, uid);
  if (role === 'OWNER') throw badRequest('Transfer ownership before leaving the workspace');
  await removeMember(wid, uid);
  await recordActivity({
    workspaceId: wid,
    actorId: uid,
    type: 'member.left',
    entityType: 'user',
    entityId: uid,
  });
  res.status(204).end();
});

workspacesRouter.post('/:wid/transfer-ownership', async (req, res) => {
  const wid = param(req, 'wid');
  const uid = userId(req);
  await requireMember(wid, uid, 'OWNER');
  const { userId: target } = body(req, transferOwnershipSchema);
  if (target === uid) throw badRequest('You already own this workspace');
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: wid, userId: target } },
  });
  if (!member || !hasWorkspaceRole(member.role, 'MEMBER'))
    throw badRequest('New owner must be a member of the workspace');
  await prisma.$transaction([
    prisma.workspaceMember.update({ where: { id: member.id }, data: { role: 'OWNER' } }),
    prisma.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId: wid, userId: uid } },
      data: { role: 'ADMIN' },
    }),
  ]);
  await audit('workspace.ownership_transferred', {
    userId: uid,
    req,
    data: { workspaceId: wid, to: target },
  });
  emitToWorkspace(wid, 'workspace:changed', { workspaceId: wid, action: 'members' });
  res.json({ ok: true });
});
