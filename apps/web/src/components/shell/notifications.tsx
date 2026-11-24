'use client';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { AtSign, Bell, CheckCheck, MessageSquare, Share2, UserPlus, Zap } from 'lucide-react';
import type { NotificationDTO } from '@syncspace/shared';
import { Button } from '@/components/ui/button';
import { Avatar } from '@/components/ui/misc';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { api } from '@/lib/api';
import { qk, useNotifications, useUnreadCount } from '@/lib/queries';
import { cn, timeAgo } from '@/lib/utils';

const ICONS = {
  INVITATION: UserPlus,
  COMMENT: MessageSquare,
  REPLY: MessageSquare,
  MENTION: AtSign,
  SHARE: Share2,
  ACTIVITY: Zap,
};

export function NotificationsButton() {
  const { data: count = 0 } = useUnreadCount();
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useNotifications();
  const qc = useQueryClient();
  const router = useRouter();
  const items = data?.pages.flatMap((p) => p.items) ?? [];

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.notifications });
    void qc.invalidateQueries({ queryKey: qk.unread });
  };

  async function open(n: NotificationDTO) {
    if (!n.readAt) {
      await api(`/notifications/${n.id}/read`, { method: 'POST' });
      refresh();
    }
    if (typeof n.data.url === 'string') router.push(n.data.url);
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className="relative flex h-7 w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          data-testid="notifications-button"
        >
          <Bell className="size-4" /> Notifications
          {count > 0 && (
            <span
              className="ml-auto rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground"
              data-testid="unread-count"
            >
              {count > 99 ? '99+' : count}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="w-96 p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <span className="font-semibold">Notifications</span>
          <Button
            variant="ghost"
            size="sm"
            disabled={count === 0}
            onClick={async () => {
              await api('/notifications/read-all', { method: 'POST' });
              refresh();
            }}
          >
            <CheckCheck /> Mark all read
          </Button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {items.length === 0 && (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">You&apos;re all caught up.</p>
          )}
          {items.map((n) => {
            const Icon = ICONS[n.type];
            return (
              <button
                key={n.id}
                onClick={() => void open(n)}
                className={cn(
                  'flex w-full gap-3 border-b px-4 py-3 text-left last:border-0 hover:bg-accent/60',
                  !n.readAt && 'bg-primary/5',
                )}
              >
                <div className="relative">
                  {n.actor ? (
                    <Avatar name={n.actor.name} color={n.actor.color} src={n.actor.avatarUrl} size={30} />
                  ) : (
                    <Icon className="size-5 text-muted-foreground" />
                  )}
                  {n.actor && (
                    <span className="absolute -bottom-1 -right-1 flex size-4 items-center justify-center rounded-full bg-background">
                      <Icon className="size-3 text-primary" />
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug">{n.title}</p>
                  {n.body && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{n.body}</p>}
                  <p className="mt-1 text-[11px] text-muted-foreground">{timeAgo(n.createdAt)}</p>
                </div>
                {!n.readAt && (
                  <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />
                )}
              </button>
            );
          })}
          {hasNextPage && (
            <button
              className="w-full py-2 text-center text-xs text-muted-foreground hover:text-foreground"
              onClick={() => void fetchNextPage()}
              disabled={isFetchingNextPage}
            >
              {isFetchingNextPage ? 'Loading…' : 'Load more'}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
