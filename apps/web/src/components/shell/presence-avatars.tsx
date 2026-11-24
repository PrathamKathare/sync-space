'use client';
import type { PresenceUser } from '@syncspace/shared';
import { Avatar } from '@/components/ui/misc';
import { Tooltip } from '@/components/ui/tooltip';

export function PresenceAvatars({
  users,
  max = 5,
  size = 26,
  selfId,
}: {
  users: PresenceUser[];
  max?: number;
  size?: number;
  selfId?: string;
}) {
  const shown = users.slice(0, max);
  const extra = users.length - shown.length;
  return (
    <div className="flex items-center -space-x-1.5" data-testid="presence-avatars">
      {shown.map((u) => (
        <Tooltip
          key={u.userId}
          content={`${u.name}${u.userId === selfId ? ' (you)' : ''}${u.connections > 1 ? ` · ${u.connections} tabs` : ''}`}
        >
          <span className="relative">
            <Avatar name={u.name} color={u.color} src={u.avatarUrl} size={size} ring />
            <span className="absolute bottom-0 right-0 size-2 rounded-full bg-success ring-2 ring-background" />
          </span>
        </Tooltip>
      ))}
      {extra > 0 && (
        <span
          className="flex items-center justify-center rounded-full bg-muted text-[11px] font-medium ring-2 ring-background"
          style={{ width: size, height: size }}
        >
          +{extra}
        </span>
      )}
    </div>
  );
}
