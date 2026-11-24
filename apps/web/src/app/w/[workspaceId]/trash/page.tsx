'use client';
import { useParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { DocIcon } from '@/components/shell/doc-icon';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { qk, useTrash } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';

export default function TrashPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { data, isLoading } = useTrash(workspaceId);
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.trash(workspaceId) });
    void qc.invalidateQueries({ queryKey: qk.documents(workspaceId) });
  };
  // Show only roots of trashed subtrees (children come back with their parent).
  const ids = new Set((data ?? []).map((d) => d.id));
  const roots = (data ?? []).filter((d) => !d.parentId || !ids.has(d.parentId));

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-8 py-10">
        <h1 className="text-2xl font-semibold">Trash</h1>
        <p className="mb-6 text-sm text-muted-foreground">Restore pages, or delete them permanently.</p>
        {isLoading ? (
          <Skeleton className="h-32" />
        ) : roots.length === 0 ? (
          <EmptyState icon={<Trash2 />} title="Trash is empty" />
        ) : (
          <Card className="divide-y">
            {roots.map((d) => (
              <div key={d.id} className="flex items-center gap-3 px-4 py-3" data-testid="trash-row">
                <DocIcon type={d.type} icon={d.icon} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{d.title || 'Untitled'}</div>
                  <div className="text-xs text-muted-foreground">
                    Deleted {d.deletedAt ? timeAgo(d.deletedAt) : ''}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await api(`/documents/${d.id}/restore`, { method: 'POST' });
                      toast.success('Restored');
                      refresh();
                    } catch (err) {
                      toast.error(errorMessage(err));
                    }
                  }}
                >
                  <RotateCcw /> Restore
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={async () => {
                    if (
                      !confirm(
                        `Permanently delete “${d.title}” and everything inside it? This cannot be undone.`,
                      )
                    )
                      return;
                    try {
                      await api(`/documents/${d.id}/permanent`, { method: 'DELETE' });
                      refresh();
                    } catch (err) {
                      toast.error(errorMessage(err));
                    }
                  }}
                >
                  Delete forever
                </Button>
              </div>
            ))}
          </Card>
        )}
      </div>
    </div>
  );
}
