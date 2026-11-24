import type { NotificationDTO, NotificationType } from '@syncspace/shared';
import { logger } from '../../lib/logger.js';
import { prisma, type Prisma } from '../../lib/prisma.js';
import { emitToUser } from '../../realtime/emitter.js';
import { publicUserSelect, toPublicUser } from '../users/dto.js';

export interface NotifyInput {
  userIds: string[];
  actorId: string | null;
  type: NotificationType;
  title: string;
  body?: string | null;
  data?: Record<string, unknown>;
}

type Row = Prisma.NotificationGetPayload<object> & {
  actor?: { id: string; name: string; email: string; avatarUrl: string | null; color: string } | null;
};

export function toNotificationDTO(n: Row): NotificationDTO {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    data: (n.data ?? {}) as Record<string, unknown>,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
    actor: toPublicUser(n.actor ?? null),
  };
}

/**
 * Durable first (DB row), then real-time delivery to `user:<id>` on every instance.
 * The actor never notifies themself. Failures are logged, never thrown into the triggering request.
 */
export async function notify(input: NotifyInput): Promise<void> {
  const recipients = [...new Set(input.userIds)].filter((id) => id !== input.actorId);
  if (recipients.length === 0) return;
  try {
    const actor = input.actorId
      ? await prisma.user.findUnique({ where: { id: input.actorId }, select: publicUserSelect })
      : null;
    const rows = await prisma.notification.createManyAndReturn({
      data: recipients.map((userId) => ({
        userId,
        actorId: input.actorId,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        data: (input.data ?? {}) as Prisma.InputJsonValue,
      })),
    });
    for (const row of rows) emitToUser(row.userId, 'notification:new', toNotificationDTO({ ...row, actor }));
  } catch (err) {
    logger.error({ err, type: input.type }, 'failed to create notifications');
  }
}
