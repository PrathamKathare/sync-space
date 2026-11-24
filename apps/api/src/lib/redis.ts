import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/**
 * Redis is optional (single-instance dev mode). When REDIS_URL is set we create:
 *  - `redis`: commands (presence, rate limiting)
 *  - `redisPub` / `redisSub`: pub/sub pair for the Socket.IO adapter and Yjs fan-out
 */
function create(name: string): Redis | null {
  if (!env.REDIS_URL) return null;
  const isCommandClient = name === 'cmd';
  const client = new Redis(env.REDIS_URL, {
    connectionName: `syncspace-${name}`,
    // Commands on the request path (rate limits, presence) must fail fast during an outage.
    maxRetriesPerRequest: isCommandClient ? 1 : 3,
    ...(isCommandClient ? { commandTimeout: 800 } : {}),
    enableAutoPipelining: true,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  });
  client.on('error', (err) => logger.warn({ err: err.message, client: name }, 'redis error'));
  client.on('reconnecting', () => logger.info({ client: name }, 'redis reconnecting'));
  return client;
}

export const redis = create('cmd');
export const redisPub = create('pub');
export const redisSub = create('sub');

export async function closeRedis(): Promise<void> {
  await Promise.allSettled([redis?.quit(), redisPub?.quit(), redisSub?.quit()]);
}

export async function redisHealthy(): Promise<boolean | null> {
  if (!redis) return null;
  try {
    return (await redis.ping()) === 'PONG';
  } catch {
    return false;
  }
}
