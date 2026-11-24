'use client';
import { useEffect } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Sidebar } from '@/components/shell/sidebar';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/misc';
import { useWorkspace } from '@/lib/queries';
import { useWorkspaceRealtime } from '@/lib/realtime';

function Shell({ workspaceId, children }: { workspaceId: string; children: React.ReactNode }) {
  useWorkspaceRealtime(workspaceId);
  const { data: workspace, error } = useWorkspace(workspaceId);

  useEffect(() => {
    if (workspace) localStorage.setItem('ss-last-ws', workspace.id);
  }, [workspace]);

  if (error) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3">
        <p className="text-lg font-semibold">Workspace not found</p>
        <p className="text-sm text-muted-foreground">
          It may have been deleted, or you no longer have access.
        </p>
        <Button asChild variant="outline">
          <Link href="/w">Go to my workspaces</Link>
        </Button>
      </div>
    );
  }
  if (!workspace) {
    return (
      <div className="flex h-dvh items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar workspace={workspace} />
      <main className="min-w-0 flex-1 overflow-hidden">{children}</main>
    </div>
  );
}

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <Shell workspaceId={workspaceId}>{children}</Shell>;
}
