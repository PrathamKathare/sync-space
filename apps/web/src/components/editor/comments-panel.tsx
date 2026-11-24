'use client';
import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, MessageSquare, MoreHorizontal, RotateCcw, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { hasDocRole, type CommentDTO, type DocRole, type MemberDTO } from '@syncspace/shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/input';
import { Avatar, EmptyState, Skeleton, Spinner } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-store';
import { qk, useComments, useMembers } from '@/lib/queries';
import { cn, timeAgo } from '@/lib/utils';

/** Textarea with @mention autocomplete over workspace members. */
function Composer({
  members,
  placeholder,
  onSubmit,
  autoFocus,
  onCancel,
}: {
  members: MemberDTO[];
  placeholder: string;
  onSubmit: (body: string, mentionIds: string[]) => Promise<void>;
  autoFocus?: boolean;
  onCancel?: () => void;
}) {
  const [value, setValue] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const mentioned = useRef(new Map<string, string>()); // userId → name
  const ref = useRef<HTMLTextAreaElement>(null);

  const suggestions = useMemo(() => {
    if (query === null) return [];
    const q = query.toLowerCase();
    return members
      .filter((m) => m.user.name.toLowerCase().includes(q) || m.user.email.toLowerCase().startsWith(q))
      .slice(0, 5);
  }, [members, query]);

  function onChange(v: string) {
    setValue(v);
    const caret = ref.current?.selectionStart ?? v.length;
    const m = /(^|\s)@([\w.-]{0,30})$/.exec(v.slice(0, caret));
    setQuery(m ? m[2]! : null);
  }

  function pick(m: MemberDTO) {
    const caret = ref.current?.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@([\w.-]{0,30})$/, `@${m.user.name} `);
    setValue(before + value.slice(caret));
    mentioned.current.set(m.userId, m.user.name);
    setQuery(null);
    ref.current?.focus();
  }

  async function submit() {
    const body = value.trim();
    if (!body) return;
    // Only keep mentions whose @Name is still present in the text.
    const ids = [...mentioned.current.entries()]
      .filter(([, name]) => body.includes(`@${name}`))
      .map(([id]) => id);
    setPending(true);
    try {
      await onSubmit(body, ids);
      setValue('');
      mentioned.current.clear();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="relative">
      <Textarea
        ref={ref}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (suggestions.length && (e.key === 'Enter' || e.key === 'Tab')) {
            e.preventDefault();
            pick(suggestions[0]!);
          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void submit();
          } else if (e.key === 'Escape') {
            setQuery(null);
            onCancel?.();
          }
        }}
        placeholder={placeholder}
        className="min-h-14 resize-none text-sm"
        data-testid="comment-input"
      />
      {suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-20 mt-1 rounded-md border bg-popover p-1 shadow-lg">
          {suggestions.map((m) => (
            <button
              key={m.userId}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(m)}
              className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-accent"
            >
              <Avatar name={m.user.name} color={m.user.color} src={m.user.avatarUrl} size={20} />
              <span className="truncate">{m.user.name}</span>
              <span className="ml-auto truncate text-xs text-muted-foreground">{m.user.email}</span>
            </button>
          ))}
        </div>
      )}
      <div className="mt-2 flex justify-end gap-2">
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button
          size="sm"
          onClick={() => void submit()}
          disabled={!value.trim() || pending}
          data-testid="comment-submit"
        >
          {pending && <Spinner />} Comment
        </Button>
      </div>
    </div>
  );
}

function Body({ text }: { text: string }) {
  // Highlight @mentions; rendered as text nodes (no HTML injection).
  const parts = text.split(/(@[\w.-]+(?: [\w.-]+)?)/g);
  return (
    <p className="whitespace-pre-wrap break-words text-sm">
      {parts.map((p, i) =>
        p.startsWith('@') ? (
          <span key={i} className="font-medium text-primary">
            {p}
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </p>
  );
}

function CommentItem({
  c,
  canModerate,
  onDelete,
}: {
  c: CommentDTO;
  canModerate: boolean;
  onDelete: (id: string) => void;
}) {
  const me = useAuth((s) => s.user);
  const mine = c.author?.id === me?.id;
  return (
    <div className="group flex gap-2.5">
      <Avatar
        name={c.author?.name ?? 'Deleted user'}
        color={c.author?.color}
        src={c.author?.avatarUrl}
        size={24}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{c.author?.name ?? 'Deleted user'}</span>
          <span className="text-xs text-muted-foreground">{timeAgo(c.createdAt)}</span>
          {(mine || canModerate) && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className="ml-auto rounded p-0.5 opacity-0 hover:bg-accent group-hover:opacity-100"
                aria-label="Comment actions"
              >
                <MoreHorizontal className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem destructive onSelect={() => onDelete(c.id)}>
                  <Trash2 /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <Body text={c.body} />
      </div>
    </div>
  );
}

export function CommentsPanel({
  docId,
  workspaceId,
  role,
  canModerate,
  draftAnchor,
  onClearDraft,
  onJump,
  onClose,
}: {
  docId: string;
  workspaceId: string;
  role: DocRole;
  canModerate: boolean;
  draftAnchor: string | null;
  onClearDraft: () => void;
  onJump: (text: string) => void;
  onClose: () => void;
}) {
  const { data: threads, isLoading } = useComments(docId);
  const { data: members = [] } = useMembers(workspaceId);
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'open' | 'resolved'>('open');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const canComment = hasDocRole(role, 'COMMENTER');
  const refresh = () => qc.invalidateQueries({ queryKey: qk.comments(docId) });

  async function create(body: string, mentionIds: string[], parentId?: string, anchorText?: string) {
    try {
      await api(`/documents/${docId}/comments`, { body: { body, mentionIds, parentId, anchorText } });
      await refresh();
    } catch (err) {
      toast.error(errorMessage(err));
      throw err;
    }
  }

  async function action(path: string, method: 'POST' | 'DELETE' = 'POST') {
    try {
      await api(path, { method });
      await refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  const visible = (threads ?? []).filter((t) => (filter === 'open' ? !t.resolvedAt : Boolean(t.resolvedAt)));

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l bg-background" data-testid="comments-panel">
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <span className="flex items-center gap-2 font-semibold">
          <MessageSquare className="size-4" /> Comments
        </span>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close comments">
          <X />
        </Button>
      </div>
      <div className="px-4 pt-3">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as 'open' | 'resolved')}>
          <TabsList className="w-full">
            <TabsTrigger value="open" className="flex-1">
              Open
            </TabsTrigger>
            <TabsTrigger value="resolved" className="flex-1">
              Resolved
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {canComment && (draftAnchor !== null || filter === 'open') && (
          <div
            className={cn('rounded-lg border p-3', draftAnchor !== null && 'border-primary/50 bg-primary/5')}
          >
            {draftAnchor && (
              <blockquote className="mb-2 line-clamp-3 border-l-2 border-primary pl-2 text-xs text-muted-foreground">
                {draftAnchor}
              </blockquote>
            )}
            <Composer
              key={draftAnchor ?? 'general'}
              autoFocus={draftAnchor !== null}
              members={members}
              placeholder={
                draftAnchor ? 'Comment on the selection… (@ to mention)' : 'Add a comment… (@ to mention)'
              }
              onCancel={draftAnchor !== null ? onClearDraft : undefined}
              onSubmit={async (body, ids) => {
                await create(body, ids, undefined, draftAnchor ?? undefined);
                onClearDraft();
              }}
            />
          </div>
        )}
        {isLoading && <Skeleton className="h-24" />}
        {!isLoading && visible.length === 0 && (
          <EmptyState
            title={filter === 'open' ? 'No open comments' : 'No resolved comments'}
            description={
              filter === 'open' && canComment ? 'Select text in the document and click Comment.' : undefined
            }
          />
        )}
        {visible.map((t) => (
          <div key={t.id} className="space-y-3 rounded-lg border bg-card p-3" data-testid="comment-thread">
            {t.anchorText && (
              <button
                className="block w-full text-left"
                onClick={() => onJump(t.anchorText!)}
                title="Show in document"
              >
                <blockquote className="line-clamp-2 border-l-2 border-amber-400 pl-2 text-xs text-muted-foreground hover:text-foreground">
                  {t.anchorText}
                </blockquote>
              </button>
            )}
            <CommentItem
              c={t}
              canModerate={canModerate}
              onDelete={(id) => void action(`/comments/${id}`, 'DELETE')}
            />
            {t.replies?.map((r) => (
              <div key={r.id} className="pl-4">
                <CommentItem
                  c={r}
                  canModerate={canModerate}
                  onDelete={(id) => void action(`/comments/${id}`, 'DELETE')}
                />
              </div>
            ))}
            {t.resolvedAt && (
              <p className="text-xs text-muted-foreground">
                Resolved by {t.resolvedBy?.name ?? 'someone'} {timeAgo(t.resolvedAt)}
              </p>
            )}
            {canComment && (
              <div className="flex items-center gap-1">
                {replyTo === t.id ? (
                  <div className="w-full">
                    <Composer
                      autoFocus
                      members={members}
                      placeholder="Reply…"
                      onCancel={() => setReplyTo(null)}
                      onSubmit={async (body, ids) => {
                        await create(body, ids, t.id);
                        setReplyTo(null);
                      }}
                    />
                  </div>
                ) : (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setReplyTo(t.id)}>
                      Reply
                    </Button>
                    {t.resolvedAt ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void action(`/comments/${t.id}/reopen`)}
                      >
                        <RotateCcw /> Reopen
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void action(`/comments/${t.id}/resolve`)}
                        data-testid="resolve-comment"
                      >
                        <Check /> Resolve
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
