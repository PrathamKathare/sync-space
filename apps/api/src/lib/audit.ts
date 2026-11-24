import type { Request } from 'express';
import { logger } from './logger.js';
import { prisma, type Prisma, type Tx } from './prisma.js';

/** Security-relevant event log (login, token reuse, role changes, deletions). */
export async function audit(
  action: string,
  opts: { userId?: string | null; req?: Request; data?: Prisma.InputJsonValue; tx?: Tx } = {},
): Promise<void> {
  const db = opts.tx ?? prisma;
  try {
    await db.auditLog.create({
      data: {
        action,
        userId: opts.userId ?? null,
        ip: opts.req?.ip ?? null,
        userAgent: opts.req?.get('user-agent')?.slice(0, 300) ?? null,
        data: opts.data ?? {},
      },
    });
  } catch (err) {
    logger.error({ err, action }, 'audit log write failed');
  }
}

/** Workspace activity feed entry. */
export async function recordActivity(
  input: {
    workspaceId: string;
    actorId: string | null;
    type: string;
    entityType: string;
    entityId: string;
    data?: Prisma.InputJsonValue;
  },
  tx?: Tx,
): Promise<void> {
  const db = tx ?? prisma;
  try {
    await db.activity.create({ data: { ...input, data: input.data ?? {} } });
  } catch (err) {
    logger.error({ err, type: input.type }, 'activity write failed');
  }
}
