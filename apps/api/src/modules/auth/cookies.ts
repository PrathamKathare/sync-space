import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { allowedOrigins, env } from '../../config/env.js';
import { forbidden } from '../../lib/errors.js';
import { ACCESS_COOKIE } from '../../middleware/auth.js';

export const REFRESH_COOKIE = 'ss_rt';
export const SESSION_HINT_COOKIE = 'ss_session';
export const CSRF_HEADER = 'x-syncspace-csrf';

const base: CookieOptions = { secure: env.COOKIE_SECURE, sameSite: 'lax' };

export function setSessionCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken?: string },
): void {
  const refreshMaxAge = env.REFRESH_TOKEN_TTL_DAYS * 86_400_000;
  if (tokens.refreshToken) {
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      ...base,
      httpOnly: true,
      path: '/api/auth',
      maxAge: refreshMaxAge,
    });
    // Non-sensitive hint used by Next.js middleware for fast redirects. Never trusted server side.
    res.cookie(SESSION_HINT_COOKIE, '1', { ...base, httpOnly: false, path: '/', maxAge: refreshMaxAge });
  }
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...base,
    httpOnly: true,
    path: '/api/files',
    maxAge: env.ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
}

export function clearSessionCookies(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, { ...base, httpOnly: true, path: '/api/auth' });
  res.clearCookie(SESSION_HINT_COOKIE, { ...base, path: '/' });
  res.clearCookie(ACCESS_COOKIE, { ...base, httpOnly: true, path: '/api/files' });
}

/**
 * CSRF defence for the cookie-authenticated endpoints (refresh/logout): a custom header cannot be
 * sent cross-origin without a CORS preflight (which our CORS policy rejects), and Origin — when the
 * browser sends it — must be an allowed origin.
 */
export function requireCsrfHeader(req: Request, _res: Response, next: NextFunction): void {
  if (req.get(CSRF_HEADER) !== '1') return next(forbidden('Missing CSRF header'));
  const origin = req.get('origin');
  if (origin && !allowedOrigins.includes(origin.replace(/\/$/, '')))
    return next(forbidden('Origin not allowed'));
  next();
}
