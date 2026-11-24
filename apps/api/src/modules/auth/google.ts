import { createHash } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { env, googleOAuthEnabled } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { randomToken, safeEqual } from '../../lib/tokens.js';
import { authLimiter } from '../../middleware/rateLimit.js';
import { loginWithGoogle } from './auth.service.js';
import { setSessionCookies } from './cookies.js';

const STATE_COOKIE = 'ss_oauth';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

export const googleRouter = Router();

function fail(res: Response, reason: string): void {
  res.redirect(`${env.APP_URL}/login?error=${encodeURIComponent(reason)}`);
}

/** Authorization-code flow with `state` (CSRF) and PKCE, both bound to a short-lived httpOnly cookie. */
googleRouter.get('/google', authLimiter, (req: Request, res: Response) => {
  if (!googleOAuthEnabled) {
    res.status(501).json({ error: { code: 'NOT_CONFIGURED', message: 'Google sign-in is not configured' } });
    return;
  }
  const state = randomToken(16);
  const verifier = randomToken(32);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  res.cookie(STATE_COOKIE, JSON.stringify({ state, verifier }), {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/api/auth/google',
    maxAge: 10 * 60 * 1000,
  });
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: env.GOOGLE_REDIRECT_URI!,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  res.redirect(`${AUTH_URL}?${params.toString()}`);
});

googleRouter.get('/google/callback', authLimiter, async (req: Request, res: Response) => {
  if (!googleOAuthEnabled) return fail(res, 'google_not_configured');
  const raw = (req.cookies as Record<string, string>)[STATE_COOKIE];
  res.clearCookie(STATE_COOKIE, { path: '/api/auth/google' });
  const code = typeof req.query.code === 'string' ? req.query.code : null;
  const state = typeof req.query.state === 'string' ? req.query.state : null;
  if (!raw || !code || !state) return fail(res, 'oauth_invalid');
  let stored: { state: string; verifier: string };
  try {
    stored = JSON.parse(raw) as { state: string; verifier: string };
  } catch {
    return fail(res, 'oauth_invalid');
  }
  if (!safeEqual(stored.state, state)) return fail(res, 'oauth_state_mismatch');

  try {
    const tokenRes = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID!,
        client_secret: env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: env.GOOGLE_REDIRECT_URI!,
        grant_type: 'authorization_code',
        code_verifier: stored.verifier,
      }),
    });
    if (!tokenRes.ok) return fail(res, 'oauth_exchange_failed');
    const tokens = (await tokenRes.json()) as { access_token?: string };
    if (!tokens.access_token) return fail(res, 'oauth_exchange_failed');
    const infoRes = await fetch(USERINFO_URL, {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    if (!infoRes.ok) return fail(res, 'oauth_profile_failed');
    const info = (await infoRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    if (!info.sub || !info.email || info.email_verified !== true) return fail(res, 'oauth_email_unverified');
    const session = await loginWithGoogle(
      { sub: info.sub, email: info.email, name: info.name ?? '', picture: info.picture },
      req,
    );
    setSessionCookies(res, session);
    res.redirect(`${env.APP_URL}/w`);
  } catch (err) {
    logger.error({ err }, 'google oauth failed');
    fail(res, 'oauth_failed');
  }
});
