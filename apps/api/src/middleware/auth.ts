import type { NextFunction, Request, Response } from 'express';
import { unauthorized } from '../lib/errors.js';
import { verifyAccessToken } from '../lib/tokens.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: { userId: string; sessionId: string };
      id?: string;
    }
  }
}

export const ACCESS_COOKIE = 'ss_at';

function extractToken(req: Request, allowCookie: boolean): string | null {
  const header = req.get('authorization');
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  if (allowCookie) {
    const c = (req.cookies as Record<string, string> | undefined)?.[ACCESS_COOKIE];
    if (c) return c;
  }
  return null;
}

/** Requires a valid bearer access token. */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractToken(req, false);
  const claims = token ? verifyAccessToken(token) : null;
  if (!claims) return next(unauthorized());
  req.auth = { userId: claims.sub, sessionId: claims.sid };
  next();
}

/**
 * For GET file downloads used in <img src>: also accepts the httpOnly access cookie (scoped to
 * /api/files). Safe from CSRF because it is read-only and the cookie is SameSite=Lax.
 */
export function requireAuthOrCookie(req: Request, _res: Response, next: NextFunction): void {
  const token = extractToken(req, true);
  const claims = token ? verifyAccessToken(token) : null;
  if (!claims) return next(unauthorized());
  req.auth = { userId: claims.sub, sessionId: claims.sid };
  next();
}

export function userId(req: Request): string {
  if (!req.auth) throw unauthorized();
  return req.auth.userId;
}
