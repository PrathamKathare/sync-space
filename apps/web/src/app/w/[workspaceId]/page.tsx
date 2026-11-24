'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Columns3, FileText, PenTool } from 'lucide-react';
import { toast } from 'sonner';
import { hasWorkspaceRole, type DocumentType } from '@syncspace/shared';
import { DOC_TYPE_LABEL, DocIcon } from '@/components/shell/doc-icon';
import { PresenceAvatars } from '@/components/shell/presence-avatars';
import { ActivityFeed } from '@/components/workspace/activity-feed';
import { Card, EmptyState, Skeleton } from '@/components/ui/misc';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-store';
import { useWorkspacePresence } from '@/lib/presence-store';
import { useCreateDocument, useDocuments, useWorkspace } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';

const QUICK: { type: DocumentType; icon: typeof FileText; label: string; hint: string }[] = [
  { type: 'PAGE', icon: FileText, label: 'New page', hint: 'Write together in real time' },
  { type: 'WHITEBOARD', icon: PenTool, label: 'New whiteboard', hint: 'Sketch and brainstorm' },
  { type: 'BOARD', icon: Columns3, label: 'New board', hint: 'Track work with Kanban' },
];

export default function WorkspaceHome() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { data: workspace } = useWorkspace(workspaceId);
  const { data: docs, isLoading } = useDocuments(workspaceId);
  const create = useCreateDocument(workspaceId);
  const router = useRouter();
  const user = useAuth((s) => s.user);
  const online = useWorkspacePresence(workspaceId);
  const recent = [...(docs ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 9);
  const canCreate = hasWorkspaceRole(workspace?.role, 'MEMBER');

  async function quick(type: DocumentType) {
    try {
      const doc = await create.mutateAsync({
        type,
        title: type === 'PAGE' ? 'Untitled' : `Untitled ${DOC_TYPE_LABEL[type].toLowerCase()}`,
      });
      router.push(`/w/${workspaceId}/d/${doc.id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-8 py-10">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-sm text-muted-foreground">{workspace?.name}</p>
            <h1 className="text-2xl font-semibold">Good to see you, {user?.name.split(' ')[0]}</h1>
          </div>
          {online.length > 0 && <PresenceAvatars users={online} selfId={user?.id} />}
        </div>

        {canCreate && (
          <div className="mt-8 grid gap-3 sm:grid-cols-3">
            {QUICK.map((q) => (
              <button
                key={q.type}
                onClick={() => void quick(q.type)}
                disabled={create.isPending}
                className="flex items-center gap-3 rounded-xl border bg-card p-4 text-left shadow-xs transition-colors hover:border-primary/40 hover:bg-accent/40"
              >
                <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <q.icon className="size-5" />
                </span>
                <span>
                  <span className="block text-sm font-medium">{q.label}</span>
                  <span className="block text-xs text-muted-foreground">{q.hint}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="mt-10 grid gap-8 lg:grid-cols-[1fr_320px]">
          <section>
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Recently updated</h2>
            {isLoading ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-20" />
                ))}
              </div>
            ) : recent.length === 0 ? (
              <EmptyState
                icon={<FileText />}
                title="Nothing here yet"
                description="Create a page, whiteboard or board to get started."
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {recent.map((d) => (
                  <Link key={d.id} href={`/w/${workspaceId}/d/${d.id}`}>
                    <Card className="flex h-full items-start gap-3 p-4 transition-colors hover:border-primary/40 hover:bg-accent/30">
                      <DocIcon type={d.type} icon={d.icon} className="mt-0.5 text-lg" />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{d.title || 'Untitled'}</div>
                        <div className="text-xs text-muted-foreground">
                          {DOC_TYPE_LABEL[d.type]} · edited {timeAgo(d.updatedAt)}
                        </div>
                      </div>
                    </Card>
                  </Link>
                ))}
              </div>
            )}
          </section>
          <section>
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Activity</h2>
            <ActivityFeed workspaceId={workspaceId} />
          </section>
        </div>
      </div>
    </div>
  );
}
