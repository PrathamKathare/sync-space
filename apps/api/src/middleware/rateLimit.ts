import type { RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { env } from '../config/env.js';
import { redis } from '../lib/redis.js';

function store(prefix: string): Options['store'] | undefined {
  if (!redis) return undefined; // memory store (single instance)
  return new RedisStore({
    prefix: `rl:${prefix}:`,
    sendCommand: (command: string, ...args: string[]) => redis!.call(command, ...args) as Promise<RedisReply>,
  });
}

function limiter(prefix: string, windowMs: number, limit: number): RequestHandler {
  if (env.RATE_LIMIT_DISABLED) return (_req, _res, next) => next();
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store: store(prefix),
    // If Redis is unreachable, let requests through rather than failing every API call (fail open).
    passOnStoreError: true,
    // Authenticated traffic is keyed per user; anonymous per IP.
    keyGenerator: (req) => req.auth?.userId ?? ipKeyGenerator(req.ip ?? '0.0.0.0'),
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, please slow down' } },
  });
}

/** Login/register brute-force protection: AUTH_RATE_LIMIT (default 20) attempts / 15 min / IP. */
export const authLimiter = limiter('auth', 15 * 60 * 1000, env.AUTH_RATE_LIMIT);
/** General API: 600 requests / minute. */
export const apiLimiter = limiter('api', 60 * 1000, 600);
/** Uploads: 30 / minute. */
export const uploadLimiter = limiter('upload', 60 * 1000, 30);
/** Invitations / sharing emails: 30 / 10 min. */
export const inviteLimiter = limiter('invite', 10 * 60 * 1000, 30);
