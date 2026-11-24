'use client';
import { Suspense } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FileQuestion } from 'lucide-react';
import { DocumentView } from '@/components/document/document-view';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/misc';
import { useDocument } from '@/lib/queries';

export default function DocumentPage() {
  const { workspaceId, docId } = useParams<{ workspaceId: string; docId: string }>();
  const { data: doc, error, isLoading } = useDocument(docId);
  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  if (error || !doc || doc.workspaceId !== workspaceId) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <FileQuestion className="size-10 text-muted-foreground" />
        <p className="text-lg font-semibold">Document not found</p>
        <p className="text-sm text-muted-foreground">
          It may have been deleted, or you don&apos;t have access.
        </p>
        <Button variant="outline" asChild>
          <Link href={`/w/${workspaceId}`}>Back to workspace</Link>
        </Button>
      </div>
    );
  }
  return (
    <Suspense>
      <DocumentView key={doc.id} doc={doc} />
    </Suspense>
  );
}
