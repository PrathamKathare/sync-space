'use client';
import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { History, RotateCcw, Save, X } from 'lucide-react';
import { toast } from 'sonner';
import * as Y from 'yjs';
import type { DocumentType, VersionDTO } from '@syncspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Avatar, Badge, EmptyState, Skeleton, Spinner } from '@/components/ui/misc';
import { WhiteboardView } from '@/components/whiteboard/whiteboard';
import { api, errorMessage } from '@/lib/api';
import { qk, useVersion, useVersions } from '@/lib/queries';
import { cn, timeAgo } from '@/lib/utils';
import { ReadOnlyPage } from './page-editor';

const REASON: Record<
  VersionDTO['reason'],
  { label: string; variant: 'default' | 'secondary' | 'outline' | 'success' }
> = {
  MANUAL: { label: 'Saved', variant: 'default' },
  AUTO: { label: 'Auto', variant: 'outline' },
  PRE_RESTORE: { label: 'Before restore', variant: 'secondary' },
  RESTORE: { label: 'Restored', variant: 'success' },
};

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function Preview({ docId, versionId, type }: { docId: string; versionId: string; type: DocumentType }) {
  const { data, isLoading } = useVersion(docId, versionId);
  const doc = useMemo(() => {
    if (!data) return null;
    const d = new Y.Doc();
    Y.applyUpdate(d, base64ToBytes(data.state));
    return d;
  }, [data]);
  useEffect(() => () => doc?.destroy(), [doc]);
  if (isLoading || !doc) return <Skeleton className="h-64" />;
  return type === 'WHITEBOARD' ? (
    <div className="h-[60vh] overflow-hidden rounded-lg border">
      <WhiteboardView doc={doc} readOnly />
    </div>
  ) : (
    <div className="max-h-[60vh] overflow-y-auto rounded-lg border p-6">
      <ReadOnlyPage doc={doc} />
    </div>
  );
}

export function HistoryPanel({
  docId,
  type,
  canEdit,
  onClose,
}: {
  docId: string;
  type: DocumentType;
  canEdit: boolean;
  onClose: () => void;
}) {
  const { data: versions, isLoading } = useVersions(docId);
  const qc = useQueryClient();
  const [selected, setSelected] = useState<VersionDTO | null>(null);
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api(`/documents/${docId}/versions`, { body: { label: label.trim() || undefined } });
      setLabel('');
      toast.success('Version saved');
      await qc.invalidateQueries({ queryKey: qk.versions(docId) });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function restore(v: VersionDTO) {
    setRestoring(true);
    try {
      await api(`/documents/${docId}/versions/${v.id}/restore`, { method: 'POST' });
      await qc.invalidateQueries({ queryKey: qk.versions(docId) });
      setSelected(null);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRestoring(false);
    }
  }

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l bg-background" data-testid="history-panel">
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <span className="flex items-center gap-2 font-semibold">
          <History className="size-4" /> Version history
        </span>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close history">
          <X />
        </Button>
      </div>
      {canEdit && (
        <form
          className="flex gap-2 border-b p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Version name (optional)"
            maxLength={120}
          />
          <Button
            type="submit"
            size="icon"
            disabled={saving}
            aria-label="Save version"
            data-testid="save-version"
          >
            {saving ? <Spinner /> : <Save />}
          </Button>
        </form>
      )}
      <div className="flex-1 overflow-y-auto p-2">
        {isLoading && <Skeleton className="m-2 h-40" />}
        {!isLoading && versions?.length === 0 && (
          <EmptyState
            title="No versions yet"
            description="Versions are saved automatically while you edit, or save one manually."
          />
        )}
        {versions?.map((v) => (
          <button
            key={v.id}
            onClick={() => setSelected(v)}
            className={cn(
              'flex w-full gap-3 rounded-md px-3 py-2.5 text-left hover:bg-accent',
              selected?.id === v.id && 'bg-accent',
            )}
            data-testid="version-item"
          >
            <span className="mt-0.5 font-mono text-xs text-muted-foreground">v{v.number}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium">
                  {v.label ?? new Date(v.createdAt).toLocaleString()}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                <Badge variant={REASON[v.reason].variant}>{REASON[v.reason].label}</Badge>
                {v.createdBy && <Avatar name={v.createdBy.name} color={v.createdBy.color} size={16} />}
                <span>{timeAgo(v.createdAt)}</span>
              </div>
            </div>
          </button>
        ))}
      </div>
      <Dialog open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="top-[6vh] max-w-4xl">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>
                  Version {selected.number}
                  {selected.label ? ` — ${selected.label}` : ''}
                </DialogTitle>
                <DialogDescription>
                  {REASON[selected.reason].label} {timeAgo(selected.createdAt)}
                  {selected.createdBy ? ` by ${selected.createdBy.name}` : ''}
                  {selected.restoredFromNumber ? ` · restored from v${selected.restoredFromNumber}` : ''}
                </DialogDescription>
              </DialogHeader>
              <Preview docId={docId} versionId={selected.id} type={type} />
              <DialogFooter>
                <Button variant="outline" onClick={() => setSelected(null)}>
                  Close
                </Button>
                {canEdit && (
                  <Button
                    onClick={() => void restore(selected)}
                    disabled={restoring}
                    data-testid="restore-version"
                  >
                    {restoring ? <Spinner /> : <RotateCcw />} Restore this version
                  </Button>
                )}
              </DialogFooter>
              <p className="text-xs text-muted-foreground">
                Restoring creates a new version; nothing in the history is deleted.
              </p>
            </>
          )}
        </DialogContent>
      </Dialog>
    </aside>
  );
}
