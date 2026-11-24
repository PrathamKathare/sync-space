import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { colorForId, type LoginInput, type RegisterInput } from '@syncspace/shared';
import { env } from '../../config/env.js';
import { audit } from '../../lib/audit.js';
import { AppError, conflict, unauthorized } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from '../../lib/password.js';
import { prisma, type User } from '../../lib/prisma.js';
import { randomToken, sha256, signAccessToken } from '../../lib/tokens.js';

/** Window in which a just-rotated refresh token is tolerated (concurrent tabs racing to refresh). */
const ROTATION_GRACE_MS = 20_000;

export interface SessionTokens {
  accessToken: string;
  /** Absent when a concurrent refresh is served within the grace window (cookie already updated). */
  refreshToken?: string;
  user: User;
}

interface Meta {
  userAgent?: string | null;
  ip?: string | null;
}

export function requestMeta(req: Request): Meta {
  return { userAgent: req.get('user-agent')?.slice(0, 300) ?? null, ip: req.ip ?? null };
}

async function issueSession(user: User, meta: Meta, familyId: string = randomUUID()): Promise<SessionTokens> {
  const refreshToken = randomToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      familyId,
      expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
      userAgent: meta.userAgent ?? null,
      ip: meta.ip ?? null,
    },
  });
  return { accessToken: signAccessToken({ sub: user.id, sid: familyId }), refreshToken, user };
}

export async function register(input: RegisterInput, req: Request): Promise<SessionTokens> {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw conflict('An account with this email already exists');
  const id = randomUUID();
  const user = await prisma.user.create({
    data: {
      id,
      email: input.email,
      name: input.name,
      passwordHash: await hashPassword(input.password),
      color: colorForId(id),
    },
  });
  await audit('auth.register', { userId: user.id, req });
  return issueSession(user, requestMeta(req));
}

export async function login(input: LoginInput, req: Request): Promise<SessionTokens> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user?.passwordHash) {
    await burnPasswordCheck(input.password);
    await audit('auth.login_failed', { req, data: { email: input.email, reason: 'unknown_user' } });
    throw unauthorized('Invalid email or password');
  }
  if (!(await verifyPassword(user.passwordHash, input.password))) {
    await audit('auth.login_failed', { userId: user.id, req, data: { reason: 'bad_password' } });
    throw unauthorized('Invalid email or password');
  }
  await audit('auth.login', { userId: user.id, req });
  return issueSession(user, requestMeta(req));
}

/**
 * Refresh-token rotation with reuse detection.
 *  - valid token → revoke it, issue a successor in the same family
 *  - already-rotated token presented again (outside the grace window) → token theft is assumed:
 *    the whole family is revoked
 */
export async function refresh(raw: string | undefined, req: Request): Promise<SessionTokens> {
  if (!raw) throw unauthorized('No session');
  const token = await prisma.refreshToken.findUnique({
    where: { tokenHash: sha256(raw) },
    include: { user: true },
  });
  if (!token) throw unauthorized('Invalid session');

  if (token.revokedAt) {
    // Revoked by logout / session revocation (no successor): simply invalid, not a theft signal.
    if (!token.replacedById) throw unauthorized('Session expired');
    const withinGrace = Date.now() - token.revokedAt.getTime() < ROTATION_GRACE_MS;
    if (withinGrace) {
      const familyAlive = await prisma.refreshToken.count({
        where: { familyId: token.familyId, revokedAt: null, expiresAt: { gt: new Date() } },
      });
      if (familyAlive > 0) {
        return { accessToken: signAccessToken({ sub: token.userId, sid: token.familyId }), user: token.user };
      }
    }
    await prisma.refreshToken.updateMany({
      where: { familyId: token.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await audit('auth.refresh_reuse_detected', {
      userId: token.userId,
      req,
      data: { familyId: token.familyId },
    });
    logger.warn({ userId: token.userId, familyId: token.familyId }, 'refresh token reuse detected');
    throw unauthorized('Session expired');
  }
  if (token.expiresAt.getTime() <= Date.now()) throw unauthorized('Session expired');

  const nextRaw = randomToken();
  const meta = requestMeta(req);
  // Conditional update guarantees only one concurrent request wins the rotation.
  const result = await prisma
    .$transaction(async (tx) => {
      const next = await tx.refreshToken.create({
        data: {
          userId: token.userId,
          tokenHash: sha256(nextRaw),
          familyId: token.familyId,
          expiresAt: token.expiresAt, // absolute session lifetime is not extended by rotation
          userAgent: meta.userAgent ?? null,
          ip: meta.ip ?? null,
        },
      });
      const revoked = await tx.refreshToken.updateMany({
        where: { id: token.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedById: next.id, lastUsedAt: new Date() },
      });
      if (revoked.count === 0) throw new AppError(409, 'ROTATION_RACE', 'Concurrent refresh');
      return next;
    })
    .catch(async (err: unknown) => {
      if (err instanceof AppError && err.code === 'ROTATION_RACE') return null;
      throw err;
    });

  if (!result) {
    // Lost the race to a parallel request: serve an access token for the family (grace path).
    return { accessToken: signAccessToken({ sub: token.userId, sid: token.familyId }), user: token.user };
  }
  return {
    accessToken: signAccessToken({ sub: token.userId, sid: token.familyId }),
    refreshToken: nextRaw,
    user: token.user,
  };
}

export async function logout(raw: string | undefined, req: Request): Promise<void> {
  if (!raw) return;
  const token = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(raw) } });
  if (!token) return;
  await prisma.refreshToken.updateMany({
    where: { familyId: token.familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await audit('auth.logout', { userId: token.userId, req });
}

export async function listSessions(userId: string, currentFamilyId: string) {
  const tokens = await prisma.refreshToken.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  return tokens.map((t) => ({
    id: t.familyId,
    userAgent: t.userAgent,
    ip: t.ip,
    createdAt: t.createdAt.toISOString(),
    lastUsedAt: t.createdAt.toISOString(),
    current: t.familyId === currentFamilyId,
  }));
}

export async function revokeSession(userId: string, familyId: string, req: Request): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { userId, familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await audit('auth.session_revoked', { userId, req, data: { familyId } });
}

export async function changePassword(
  userId: string,
  currentPassword: string | undefined,
  newPassword: string,
  sessionId: string,
  req: Request,
): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.passwordHash) {
    if (!currentPassword || !(await verifyPassword(user.passwordHash, currentPassword))) {
      throw new AppError(400, 'INVALID_PASSWORD', 'Current password is incorrect');
    }
  }
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(newPassword) } }),
    // Sign out every other session.
    prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null, NOT: { familyId: sessionId } },
      data: { revokedAt: new Date() },
    }),
  ]);
  await audit('auth.password_changed', { userId, req });
}

/** Google sign-in: link by googleId, else by verified email, else create. */
export async function loginWithGoogle(
  profile: { sub: string; email: string; name: string; picture?: string },
  req: Request,
): Promise<SessionTokens> {
  const email = profile.email.toLowerCase();
  let user = await prisma.user.findUnique({ where: { googleId: profile.sub } });
  if (!user) {
    const byEmail = await prisma.user.findUnique({ where: { email } });
    if (byEmail) {
      user = await prisma.user.update({
        where: { id: byEmail.id },
        data: { googleId: profile.sub, avatarUrl: byEmail.avatarUrl ?? profile.picture ?? null },
      });
    } else {
      const id = randomUUID();
      user = await prisma.user.create({
        data: {
          id,
          email,
          name: profile.name || email.split('@')[0]!,
          googleId: profile.sub,
          avatarUrl: profile.picture ?? null,
          color: colorForId(id),
        },
      });
      await audit('auth.register', { userId: user.id, req, data: { provider: 'google' } });
    }
  }
  await audit('auth.login', { userId: user.id, req, data: { provider: 'google' } });
  return issueSession(user, requestMeta(req));
}
