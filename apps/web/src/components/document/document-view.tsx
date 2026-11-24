'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Cloud, CloudOff, History, Lock, MessageSquare, RotateCcw, Share2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { hasDocRole, type DocumentDTO } from '@syncspace/shared';
import { CommentsPanel } from '@/components/editor/comments-panel';
import { HistoryPanel } from '@/components/editor/history-panel';
import { PageEditor, type PageEditorHandle } from '@/components/editor/page-editor';
import { ShareDialog } from '@/components/editor/share-dialog';
import { KanbanBoard } from '@/components/kanban/kanban-board';
import { PresenceAvatars } from '@/components/shell/presence-avatars';
import { Button } from '@/components/ui/button';
import { Badge, Spinner } from '@/components/ui/misc';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip } from '@/components/ui/tooltip';
import { WhiteboardView } from '@/components/whiteboard/whiteboard';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-store';
import { useCollabDoc, type CollabState } from '@/lib/collab';
import { useDocPresence } from '@/lib/presence-store';
import { useUpdateDocument, useWorkspace } from '@/lib/queries';
import { useDocRoom, useDocumentRealtime } from '@/lib/realtime';
import { cn } from '@/lib/utils';

const EMOJIS = [
  '📄',
  '📝',
  '📌',
  '🚀',
  '💡',
  '✅',
  '📊',
  '🎯',
  '🧭',
  '📚',
  '🛠️',
  '🎨',
  '🗂️',
  '🔥',
  '⭐',
  '👋',
];

function TitleInput({ doc, editable }: { doc: DocumentDTO; editable: boolean }) {
  const update = useUpdateDocument(doc.id, doc.workspaceId);
  const [value, setValue] = useState(doc.title);
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Accept remote renames unless the user is typing.
  useEffect(() => {
    if (!focused.current) setValue(doc.title);
  }, [doc.title]);

  function save(v: string) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (v !== doc.title) update.mutate({ title: v });
    }, 400);
  }

  return (
    <input
      value={value}
      readOnly={!editable}
      onFocus={() => (focused.current = true)}
      onBlur={() => (focused.current = false)}
      onChange={(e) => {
        setValue(e.target.value);
        save(e.target.value);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      placeholder="Untitled"
      maxLength={200}
      aria-label="Document title"
      data-testid="doc-title"
      className="w-full min-w-0 bg-transparent text-sm font-medium outline-none placeholder:text-muted-foreground"
    />
  );
}

function IconPicker({ doc, editable }: { doc: DocumentDTO; editable: boolean }) {
  const update = useUpdateDocument(doc.id, doc.workspaceId);
  const fallback = doc.type === 'WHITEBOARD' ? '🎨' : doc.type === 'BOARD' ? '📋' : '📄';
  if (!editable) return <span className="text-lg">{doc.icon ?? fallback}</span>;
  return (
    <Popover>
      <PopoverTrigger className="rounded px-1 text-lg hover:bg-accent" aria-label="Change icon">
        {doc.icon ?? fallback}
      </PopoverTrigger>
      <PopoverContent className="grid w-64 grid-cols-8 gap-1 p-2" align="start">
        {EMOJIS.map((e) => (
          <button
            key={e}
            className="rounded p-1 text-lg hover:bg-accent"
            onClick={() => update.mutate({ icon: e })}
          >
            {e}
          </button>
        ))}
        <button
          className="col-span-8 mt-1 rounded py-1 text-xs text-muted-foreground hover:bg-accent"
          onClick={() => update.mutate({ icon: null })}
        >
          Remove icon
        </button>
      </PopoverContent>
    </Popover>
  );
}

function ConnectionBadge({ collab }: { collab: CollabState | null }) {
  if (!collab) return null;
  const { status, synced } = collab;
  const label =
    status === 'connected'
      ? synced
        ? 'Saved & synced'
        : 'Syncing…'
      : status === 'disconnected'
        ? 'Offline — edits are kept locally'
        : status === 'denied'
          ? 'No access'
          : 'Connecting…';
  return (
    <Tooltip content={label} side="bottom">
      <span
        className={cn(
          'flex items-center gap-1 text-xs',
          status === 'connected' && synced ? 'text-muted-foreground' : 'text-amber-600',
        )}
        data-testid="sync-status"
        data-status={status}
        data-synced={synced}
      >
        {status === 'connected' ? (
          synced ? (
            <Cloud className="size-4" />
          ) : (
            <Spinner className="size-3" />
          )
        ) : (
          <CloudOff className="size-4" />
        )}
        <span className="hidden md:inline">
          {status === 'connected'
            ? synced
              ? 'Synced'
              : 'Syncing'
            : status === 'disconnected'
              ? 'Offline'
              : status === 'denied'
                ? 'No access'
                : 'Connecting'}
        </span>
      </span>
    </Tooltip>
  );
}

function CollabBody({
  doc,
  collab,
  onComment,
  editorRef,
}: {
  doc: DocumentDTO;
  collab: CollabState;
  onComment: (t: string) => void;
  editorRef: React.Ref<PageEditorHandle>;
}) {
  const user = useAuth((s) => s.user)!;
  const caretUser = useMemo(() => ({ name: user.name, color: user.color }), [user.name, user.color]);
  const editable = collab.role === 'EDITOR';
  if (collab.status === 'denied') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
        <Lock className="size-8 text-muted-foreground" />
        <p className="font-medium">You no longer have access to this document</p>
      </div>
    );
  }
  if (!collab.ready) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  if (doc.type === 'WHITEBOARD')
    return <WhiteboardView doc={collab.doc} provider={collab.provider} readOnly={!editable} />;
  return (
    <PageEditor
      ref={editorRef}
      doc={collab.doc}
      provider={collab.provider}
      user={caretUser}
      editable={editable}
      workspaceId={doc.workspaceId}
      docId={doc.id}
      onComment={onComment}
    />
  );
}

function BoardRoom({ docId }: { docId: string }) {
  useDocRoom(docId);
  return null;
}

export function DocumentView({ doc }: { doc: DocumentDTO }) {
  const user = useAuth((s) => s.user);
  const { data: workspace } = useWorkspace(doc.workspaceId);
  const isCollab = doc.type !== 'BOARD' && !doc.deletedAt;
  const collab = useCollabDoc(isCollab ? doc.id : `noop-${doc.id}`, isCollab ? user : null);
  const present = useDocPresence(doc.id);
  const [panel, setPanel] = useState<'comments' | 'history' | null>(null);
  const [draftAnchor, setDraftAnchor] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const editorRef = useRef<PageEditorHandle>(null);
  const params = useSearchParams();
  const router = useRouter();
  useDocumentRealtime(doc.id, doc.workspaceId);

  const role = collab?.role ?? doc.role;
  const canEdit = hasDocRole(role, 'EDITOR');
  const canManage = canEdit && workspace?.role !== 'GUEST';
  const canModerate = workspace?.role === 'OWNER' || workspace?.role === 'ADMIN';

  // Deep link from a notification: ?comment=<id> opens the comments panel.
  useEffect(() => {
    if (params.get('comment')) setPanel('comments');
  }, [params]);

  if (doc.deletedAt) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <Trash2 className="size-8 text-muted-foreground" />
        <p className="font-medium">“{doc.title}” is in the trash</p>
        {canManage && (
          <Button
            onClick={async () => {
              try {
                await api(`/documents/${doc.id}/restore`, { method: 'POST' });
                router.refresh();
                toast.success('Restored');
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          >
            <RotateCcw /> Restore
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <IconPicker doc={doc} editable={canEdit} />
        <div className="min-w-0 flex-1">
          <TitleInput doc={doc} editable={canEdit} />
        </div>
        {doc.visibility === 'PRIVATE' && (
          <Badge variant="outline">
            <Lock className="size-3" /> Private
          </Badge>
        )}
        {!canEdit && <Badge variant="secondary">{role === 'COMMENTER' ? 'Can comment' : 'View only'}</Badge>}
        {isCollab && <ConnectionBadge collab={collab} />}
        {present.length > 0 && <PresenceAvatars users={present} selfId={user?.id} />}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPanel(panel === 'comments' ? null : 'comments')}
          aria-pressed={panel === 'comments'}
          data-testid="toggle-comments"
        >
          <MessageSquare /> <span className="hidden lg:inline">Comments</span>
        </Button>
        {doc.type !== 'BOARD' && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setPanel(panel === 'history' ? null : 'history')}
            aria-pressed={panel === 'history'}
            data-testid="toggle-history"
          >
            <History /> <span className="hidden lg:inline">History</span>
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => setShareOpen(true)} data-testid="share-button">
          <Share2 /> Share
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto">
          {doc.type === 'BOARD' ? (
            <>
              <BoardRoom docId={doc.id} />
              <KanbanBoard docId={doc.id} workspaceId={doc.workspaceId} />
            </>
          ) : collab ? (
            <CollabBody
              doc={doc}
              collab={collab}
              editorRef={editorRef}
              onComment={(text) => {
                setDraftAnchor(text);
                setPanel('comments');
              }}
            />
          ) : null}
        </div>
        {panel === 'comments' && (
          <CommentsPanel
            docId={doc.id}
            workspaceId={doc.workspaceId}
            role={role}
            canModerate={canModerate}
            draftAnchor={draftAnchor}
            onClearDraft={() => setDraftAnchor(null)}
            onJump={(t) => {
              if (!editorRef.current?.focusText(t)) toast('That text is no longer in the document');
            }}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === 'history' && (
          <HistoryPanel docId={doc.id} type={doc.type} canEdit={canEdit} onClose={() => setPanel(null)} />
        )}
      </div>
      <ShareDialog doc={doc} open={shareOpen} onOpenChange={setShareOpen} canManage={canManage} />
    </div>
  );
}
