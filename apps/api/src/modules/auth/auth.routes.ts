import { Router } from 'express';
import { changePasswordSchema, loginSchema, registerSchema, updateProfileSchema } from '@syncspace/shared';
import { googleOAuthEnabled } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { requireAuth, userId } from '../../middleware/auth.js';
import { authLimiter } from '../../middleware/rateLimit.js';
import { body } from '../../middleware/validate.js';
import { toUserDTO } from '../users/dto.js';
import * as auth from './auth.service.js';
import { clearSessionCookies, REFRESH_COOKIE, requireCsrfHeader, setSessionCookies } from './cookies.js';
import { googleRouter } from './google.js';

export const authRouter = Router();

authRouter.get('/providers', (_req, res) => {
  res.json({ password: true, google: googleOAuthEnabled });
});

authRouter.post('/register', authLimiter, async (req, res) => {
  const session = await auth.register(body(req, registerSchema), req);
  setSessionCookies(res, session);
  res.status(201).json({ accessToken: session.accessToken, user: toUserDTO(session.user) });
});

authRouter.post('/login', authLimiter, async (req, res) => {
  const session = await auth.login(body(req, loginSchema), req);
  setSessionCookies(res, session);
  res.json({ accessToken: session.accessToken, user: toUserDTO(session.user) });
});

authRouter.post('/refresh', requireCsrfHeader, async (req, res) => {
  try {
    const session = await auth.refresh((req.cookies as Record<string, string>)[REFRESH_COOKIE], req);
    setSessionCookies(res, session);
    res.json({ accessToken: session.accessToken, user: toUserDTO(session.user) });
  } catch (err) {
    clearSessionCookies(res);
    throw err;
  }
});

authRouter.post('/logout', requireCsrfHeader, async (req, res) => {
  await auth.logout((req.cookies as Record<string, string>)[REFRESH_COOKIE], req);
  clearSessionCookies(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: userId(req) } });
  if (!user) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Account no longer exists' } });
    return;
  }
  res.json({ user: toUserDTO(user) });
});

authRouter.patch('/me', requireAuth, async (req, res) => {
  const input = body(req, updateProfileSchema);
  const user = await prisma.user.update({ where: { id: userId(req) }, data: input });
  res.json({ user: toUserDTO(user) });
});

authRouter.post('/change-password', requireAuth, authLimiter, async (req, res) => {
  const input = body(req, changePasswordSchema);
  await auth.changePassword(userId(req), input.currentPassword, input.newPassword, req.auth!.sessionId, req);
  res.status(204).end();
});

authRouter.get('/sessions', requireAuth, async (req, res) => {
  res.json({ sessions: await auth.listSessions(userId(req), req.auth!.sessionId) });
});

authRouter.delete('/sessions/:id', requireAuth, async (req, res) => {
  await auth.revokeSession(userId(req), String(req.params.id), req);
  res.status(204).end();
});

authRouter.use(googleRouter);
