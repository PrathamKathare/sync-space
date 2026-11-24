import { Router } from 'express';
import { createInvitationSchema, hasWorkspaceRole, type InvitationDTO } from '@syncspace/shared';
import { env } from '../../config/env.js';
import { audit, recordActivity } from '../../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { sendMail } from '../../lib/mailer.js';
import { prisma } from '../../lib/prisma.js';
import { randomToken, sha256 } from '../../lib/tokens.js';
import { requireAuth, userId } from '../../middleware/auth.js';
import { inviteLimiter } from '../../middleware/rateLimit.js';
import { body, param } from '../../middleware/validate.js';
import { emitToWorkspace } from '../../realtime/emitter.js';
import { notify } from '../notifications/notifications.service.js';
import { publicUserSelect, toPublicUser } from '../users/dto.js';
import { requireMember } from '../workspaces/access.js';

const INVITE_TTL_MS = 7 * 86_400_000;

/** Mounted under /workspaces/:wid/invitations */
export const workspaceInvitationsRouter = Router({ mergeParams: true });
workspaceInvitationsRouter.use(requireAuth);

workspaceInvitationsRouter.get('/', async (req, res) => {
  const wid = param(req, 'wid');
  await requireMember(wid, userId(req), 'ADMIN');
  const invites = await prisma.invitation.findMany({
    where: { workspaceId: wid, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    include: { invitedBy: { select: publicUserSelect } },
    orderBy: { createdAt: 'desc' },
  });
  const dto: InvitationDTO[] = invites.map((i) => ({
    id: i.id,
    email: i.email,
    role: i.role,
    expiresAt: i.expiresAt.toISOString(),
    createdAt: i.createdAt.toISOString(),
    invitedBy: toPublicUser(i.invitedBy),
  }));
  res.json({ invitations: dto });
});

workspaceInvitationsRouter.post('/', inviteLimiter, async (req, res) => {
  const wid = param(req, 'wid');
  const actor = userId(req);
  const actorRole = await requireMember(wid, actor, 'ADMIN');
  const input = body(req, createInvitationSchema);
  if (input.role === 'ADMIN' && actorRole !== 'OWNER') throw forbidden('Only the owner can invite admins');

  const existingUser = await prisma.user.findUnique({ where: { email: input.email } });
  if (existingUser) {
    const member = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: wid, userId: existingUser.id } },
    });
    if (member && member.role !== 'GUEST') throw conflict('This person is already a member');
  }

  const token = randomToken();
  const [workspace, inviter] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: wid } }),
    prisma.user.findUniqueOrThrow({ where: { id: actor }, select: publicUserSelect }),
  ]);
  // Re-inviting the same email replaces any previous pending invitation (idempotent from the UI's view).
  const invite = await prisma.$transaction(async (tx) => {
    await tx.invitation.updateMany({
      where: { workspaceId: wid, email: input.email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return tx.invitation.create({
      data: {
        workspaceId: wid,
        email: input.email,
        role: input.role,
        tokenHash: sha256(token),
        invitedById: actor,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      },
    });
  });

  const inviteUrl = `${env.APP_URL}/invite/${token}`;
  await sendMail({
    to: input.email,
    subject: `${inviter.name} invited you to ${workspace.name} on SyncSpace`,
    text: `${inviter.name} invited you to join "${workspace.name}" on SyncSpace.\n\nAccept the invitation: ${inviteUrl}\n\nThis link expires in 7 days.`,
  });
  if (existingUser) {
    await notify({
      userIds: [existingUser.id],
      actorId: actor,
      type: 'INVITATION',
      title: `${inviter.name} invited you to ${workspace.name}`,
      data: { url: `/invite/${token}`, workspaceId: wid },
    });
  }
  await audit('workspace.invitation_created', {
    userId: actor,
    req,
    data: { workspaceId: wid, email: input.email, role: input.role },
  });
  const dto: InvitationDTO = {
    id: invite.id,
    email: invite.email,
    role: invite.role,
    expiresAt: invite.expiresAt.toISOString(),
    createdAt: invite.createdAt.toISOString(),
    invitedBy: inviter,
    inviteUrl,
  };
  res.status(201).json({ invitation: dto });
});

workspaceInvitationsRouter.delete('/:id', async (req, res) => {
  const wid = param(req, 'wid');
  await requireMember(wid, userId(req), 'ADMIN');
  const r = await prisma.invitation.updateMany({
    where: { id: param(req, 'id'), workspaceId: wid, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (r.count === 0) throw notFound('Invitation');
  res.status(204).end();
});

/** Mounted under /invitations */
export const invitationsRouter = Router();

async function findInvite(token: string) {
  if (!token || token.length > 100) throw notFound('Invitation');
  const invite = await prisma.invitation.findUnique({
    where: { tokenHash: sha256(token) },
    include: { workspace: true, invitedBy: { select: publicUserSelect } },
  });
  if (!invite || invite.revokedAt) throw notFound('Invitation');
  return invite;
}

invitationsRouter.get('/:token', async (req, res) => {
  const invite = await findInvite(String(req.params.token));
  res.json({
    invitation: {
      workspaceName: invite.workspace.name,
      invitedBy: invite.invitedBy?.name ?? null,
      email: invite.email,
      role: invite.role,
      expired: invite.expiresAt.getTime() < Date.now(),
      accepted: Boolean(invite.acceptedAt),
    },
  });
});

invitationsRouter.post('/:token/accept', requireAuth, async (req, res) => {
  const uid = userId(req);
  const invite = await findInvite(String(req.params.token));
  if (invite.acceptedAt) throw badRequest('This invitation has already been used');
  if (invite.expiresAt.getTime() < Date.now()) throw badRequest('This invitation has expired');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: uid } });
  // Invitations are bound to the invited email address.
  if (user.email !== invite.email) throw forbidden(`This invitation was sent to ${invite.email}`);

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.invitation.updateMany({
      where: { id: invite.id, acceptedAt: null },
      data: { acceptedAt: new Date() },
    });
    if (claimed.count === 0) throw badRequest('This invitation has already been used');
    const existing = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: invite.workspaceId, userId: uid } },
    });
    if (!existing) {
      await tx.workspaceMember.create({
        data: { workspaceId: invite.workspaceId, userId: uid, role: invite.role },
      });
    } else if (!hasWorkspaceRole(existing.role, invite.role)) {
      await tx.workspaceMember.update({ where: { id: existing.id }, data: { role: invite.role } });
    }
    await recordActivity(
      {
        workspaceId: invite.workspaceId,
        actorId: uid,
        type: 'member.joined',
        entityType: 'user',
        entityId: uid,
        data: { role: invite.role },
      },
      tx,
    );
  });
  await audit('workspace.invitation_accepted', {
    userId: uid,
    req,
    data: { workspaceId: invite.workspaceId },
  });
  if (invite.invitedById) {
    await notify({
      userIds: [invite.invitedById],
      actorId: uid,
      type: 'ACTIVITY',
      title: `${user.name} joined ${invite.workspace.name}`,
      data: { workspaceId: invite.workspaceId, url: `/w/${invite.workspaceId}` },
    });
  }
  emitToWorkspace(invite.workspaceId, 'workspace:changed', {
    workspaceId: invite.workspaceId,
    action: 'members',
  });
  res.json({ workspaceId: invite.workspaceId });
});
