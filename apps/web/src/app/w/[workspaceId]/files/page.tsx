'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Download, File, FileImage, FileText, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Avatar, Card, EmptyState, Skeleton, Spinner } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { qk, uploadFile, useDocuments, useFiles } from '@/lib/queries';
import { formatBytes, timeAgo } from '@/lib/utils';

export default function FilesPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { data: files, isLoading } = useFiles(workspaceId);
  const { data: docs } = useDocuments(workspaceId);
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const docTitle = new Map((docs ?? []).map((d) => [d.id, d.title]));

  async function onFiles(list: FileList | null) {
    if (!list?.length) return;
    setUploading(true);
    try {
      for (const f of Array.from(list)) await uploadFile(workspaceId, f);
      toast.success(list.length === 1 ? 'File uploaded' : `${list.length} files uploaded`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUploading(false);
      void qc.invalidateQueries({ queryKey: ['files', workspaceId] });
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div
        className="mx-auto max-w-4xl px-8 py-10"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void onFiles(e.dataTransfer.files);
        }}
      >
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold">Files</h1>
            <p className="text-sm text-muted-foreground">
              Images, PDFs, Office documents, text and zip files up to 10 MB. Drop files anywhere here.
            </p>
          </div>
          <Button onClick={() => input.current?.click()} disabled={uploading} data-testid="upload-button">
            {uploading ? <Spinner /> : <Upload />} Upload
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(e) => void onFiles(e.target.files)}
            data-testid="file-input"
          />
        </div>
        {isLoading ? (
          <Skeleton className="h-40" />
        ) : !files?.length ? (
          <EmptyState
            icon={<Upload />}
            title="No files yet"
            description="Upload files to share them with your workspace, or insert images into pages."
          />
        ) : (
          <Card className="divide-y">
            {files.map((f) => {
              const Icon = f.mimeType.startsWith('image/')
                ? FileImage
                : f.mimeType === 'application/pdf' || f.mimeType.startsWith('text/')
                  ? FileText
                  : File;
              return (
                <div key={f.id} className="flex items-center gap-3 px-4 py-3" data-testid="file-row">
                  {f.mimeType.startsWith('image/') ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={f.url} alt="" className="size-10 rounded object-cover" />
                  ) : (
                    <Icon className="size-10 rounded bg-muted p-2 text-muted-foreground" />
                  )}
                  <div className="min-w-0 flex-1">
                    <a
                      href={f.url}
                      target="_blank"
                      rel="noreferrer"
                      className="block truncate text-sm font-medium hover:underline"
                    >
                      {f.filename}
                    </a>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      {formatBytes(f.size)} · {timeAgo(f.createdAt)}
                      {f.uploader && (
                        <>
                          · <Avatar name={f.uploader.name} color={f.uploader.color} size={14} />{' '}
                          {f.uploader.name}
                        </>
                      )}
                      {f.documentId && docTitle.has(f.documentId) && (
                        <>
                          · in{' '}
                          <Link className="hover:underline" href={`/w/${workspaceId}/d/${f.documentId}`}>
                            {docTitle.get(f.documentId)}
                          </Link>
                        </>
                      )}
                    </div>
                  </div>
                  <Button variant="ghost" size="icon-sm" asChild aria-label="Download">
                    <a href={`${f.url}?download=1`}>
                      <Download />
                    </a>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Delete file"
                    onClick={async () => {
                      if (!confirm(`Delete ${f.filename}?`)) return;
                      try {
                        await api(`/files/${f.id}`, { method: 'DELETE' });
                        void qc.invalidateQueries({ queryKey: qk.files(workspaceId) });
                      } catch (err) {
                        toast.error(errorMessage(err));
                      }
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
              );
            })}
          </Card>
        )}
      </div>
    </div>
  );
}
