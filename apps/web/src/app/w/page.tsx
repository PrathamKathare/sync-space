'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { CreateWorkspaceForm } from '@/components/shell/create-workspace-dialog';
import { Spinner } from '@/components/ui/misc';
import { useWorkspaces } from '@/lib/queries';

export default function WorkspacesIndex() {
  const { data, isLoading } = useWorkspaces();
  const router = useRouter();

  useEffect(() => {
    if (!data || data.length === 0) return;
    const last = typeof window !== 'undefined' ? localStorage.getItem('ss-last-ws') : null;
    const target = data.find((w) => w.id === last) ?? data[0]!;
    router.replace(`/w/${target.id}`);
  }, [data, router]);

  if (isLoading || (data && data.length > 0)) {
    return (
      <div className="flex h-dvh items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  return (
    <div className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-primary/5 to-background px-4">
      <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">
        <h1 className="text-xl font-semibold">Create your first workspace</h1>
        <p className="mb-5 mt-1 text-sm text-muted-foreground">
          We&apos;ll add a welcome page and a starter board so you can explore.
        </p>
        <CreateWorkspaceForm />
      </div>
    </div>
  );
}
