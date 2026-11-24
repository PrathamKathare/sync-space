'use client';
import type { ActivityDTO } from '@syncspace/shared';
import { Avatar, Skeleton } from '@/components/ui/misc';
import { useActivity } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';

function describe(a: ActivityDTO): string {
  const d = a.data as Record<string, string | number | undefined>;
  const title = d.title ? `“${d.title}”` : 'a document';
  switch (a.type) {
    case 'workspace.created':
      return `created the workspace`;
    case 'workspace.updated':
      return `updated workspace settings`;
    case 'document.created':
      return `created ${title}`;
    case 'document.renamed':
      return `renamed “${d.from}” to “${d.to}”`;
    case 'document.trashed':
      return `moved ${title} to trash`;
    case 'document.restored':
      return `restored ${title} from trash`;
    case 'document.restored_version':
      return `restored ${title} to version ${d.version}`;
    case 'comment.created':
      return `commented on ${title}`;
    case 'comment.replied':
      return `replied on ${title}`;
    case 'card.created':
      return `added card “${d.title}” to ${d.board}`;
    case 'card.moved':
      return `moved card “${d.title}” on ${d.board}`;
    case 'file.uploaded':
      return `uploaded ${d.filename}`;
    case 'member.joined':
      return `joined the workspace`;
    case 'member.left':
      return `left the workspace`;
    case 'member.removed':
      return `removed a member`;
    default:
      return a.type;
  }
}

export function ActivityFeed({ workspaceId }: { workspaceId: string }) {
  const { data, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } = useActivity(workspaceId);
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  if (isLoading)
    return (
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    );
  if (items.length === 0) return <p className="text-sm text-muted-foreground">No activity yet.</p>;
  return (
    <ol className="space-y-4" data-testid="activity-feed">
      {items.map((a) => (
        <li key={a.id} className="flex gap-3">
          <Avatar
            name={a.actor?.name ?? 'System'}
            color={a.actor?.color}
            src={a.actor?.avatarUrl}
            size={28}
          />
          <div className="text-sm">
            <span className="font-medium">{a.actor?.name ?? 'Someone'}</span>{' '}
            <span className="text-muted-foreground">{describe(a)}</span>
            <div className="text-xs text-muted-foreground">{timeAgo(a.createdAt)}</div>
          </div>
        </li>
      ))}
      {hasNextPage && (
        <button
          className="text-xs text-muted-foreground hover:text-foreground"
          onClick={() => void fetchNextPage()}
          disabled={isFetchingNextPage}
        >
          {isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </ol>
  );
}
