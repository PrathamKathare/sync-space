import { PRESENCE_TTL_MS, type PresenceUser } from '@syncspace/shared';
import { logger } from '../lib/logger.js';
import { redis } from '../lib/redis.js';

/**
 * Presence is ephemeral: one entry per *connection* (socket) per scope, with a heartbeat timestamp.
 * Readers drop entries older than PRESENCE_TTL_MS, which handles crashed instances / lost
 * disconnects. Entries are collapsed per user so multiple tabs show as one person.
 *
 * Redis layout: HASH presence:<scope>  field = socketId  value = JSON entry  (+ key TTL as GC)
 */
export interface PresenceEntry {
  userId: string;
  name: string;
  color: string;
  avatarUrl: string | null;
  ts: number;
}

interface Store {
  set(scope: string, socketId: string, entry: PresenceEntry): Promise<void>;
  remove(scope: string, socketId: string): Promise<void>;
  entries(scope: string): Promise<Map<string, PresenceEntry>>;
  purge(scope: string, socketIds: string[]): Promise<void>;
}

class MemoryStore implements Store {
  private data = new Map<string, Map<string, PresenceEntry>>();
  async set(scope: string, socketId: string, entry: PresenceEntry) {
    let m = this.data.get(scope);
    if (!m) this.data.set(scope, (m = new Map()));
    m.set(socketId, entry);
  }
  async remove(scope: string, socketId: string) {
    const m = this.data.get(scope);
    m?.delete(socketId);
    if (m && m.size === 0) this.data.delete(scope);
  }
  async entries(scope: string) {
    return new Map(this.data.get(scope) ?? []);
  }
  async purge(scope: string, socketIds: string[]) {
    for (const id of socketIds) await this.remove(scope, id);
  }
}

class RedisStore implements Store {
  private key = (scope: string) => `presence:${scope}`;
  async set(scope: string, socketId: string, entry: PresenceEntry) {
    await redis!
      .multi()
      .hset(this.key(scope), socketId, JSON.stringify(entry))
      .pexpire(this.key(scope), 3_600_000)
      .exec();
  }
  async remove(scope: string, socketId: string) {
    await redis!.hdel(this.key(scope), socketId);
  }
  async entries(scope: string) {
    const raw = await redis!.hgetall(this.key(scope));
    const out = new Map<string, PresenceEntry>();
    for (const [k, v] of Object.entries(raw)) {
      try {
        out.set(k, JSON.parse(v) as PresenceEntry);
      } catch {
        /* skip corrupt entry */
      }
    }
    return out;
  }
  async purge(scope: string, socketIds: string[]) {
    if (socketIds.length) await redis!.hdel(this.key(scope), ...socketIds);
  }
}

const store: Store = redis ? new RedisStore() : new MemoryStore();

export async function setPresence(scope: string, socketId: string, entry: Omit<PresenceEntry, 'ts'>) {
  try {
    await store.set(scope, socketId, { ...entry, ts: Date.now() });
  } catch (err) {
    logger.warn({ err, scope }, 'presence set failed');
  }
}

export async function removePresence(scope: string, socketId: string) {
  try {
    await store.remove(scope, socketId);
  } catch (err) {
    logger.warn({ err, scope }, 'presence remove failed');
  }
}

/** Live users in a scope (stale connections are purged as a side effect). */
export async function listPresence(scope: string): Promise<PresenceUser[]> {
  let entries: Map<string, PresenceEntry>;
  try {
    entries = await store.entries(scope);
  } catch (err) {
    logger.warn({ err, scope }, 'presence read failed');
    return [];
  }
  const cutoff = Date.now() - PRESENCE_TTL_MS;
  const stale: string[] = [];
  const byUser = new Map<string, PresenceUser>();
  for (const [socketId, e] of entries) {
    if (e.ts < cutoff) {
      stale.push(socketId);
      continue;
    }
    const existing = byUser.get(e.userId);
    if (existing) {
      existing.connections++;
      if (e.ts > Date.parse(existing.lastActiveAt)) existing.lastActiveAt = new Date(e.ts).toISOString();
    } else {
      byUser.set(e.userId, {
        userId: e.userId,
        name: e.name,
        color: e.color,
        avatarUrl: e.avatarUrl,
        connections: 1,
        lastActiveAt: new Date(e.ts).toISOString(),
      });
    }
  }
  if (stale.length) store.purge(scope, stale).catch(() => undefined);
  return [...byUser.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function presenceSignature(users: PresenceUser[]): string {
  return users.map((u) => `${u.userId}:${u.connections}`).join('|');
}
