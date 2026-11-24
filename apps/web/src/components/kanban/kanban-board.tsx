'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Calendar, MoreHorizontal, Plus, Tag, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import type { BoardCardDTO, BoardDTO, DocRole, MemberDTO, UpdateCardInput } from '@syncspace/shared';
import { positionBetween } from '@syncspace/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input, Label, NativeSelect, Textarea } from '@/components/ui/input';
import { Avatar, Badge, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { qk, useBoard, useMembers } from '@/lib/queries';
import { cn } from '@/lib/utils';

const LABEL_COLORS = [
  'bg-rose-500/15 text-rose-600',
  'bg-amber-500/15 text-amber-700',
  'bg-emerald-500/15 text-emerald-700',
  'bg-sky-500/15 text-sky-700',
  'bg-violet-500/15 text-violet-700',
];
function labelClass(l: string): string {
  let h = 0;
  for (const c of l) h = (h * 31 + c.charCodeAt(0)) | 0;
  return LABEL_COLORS[Math.abs(h) % LABEL_COLORS.length]!;
}

function CardDialog({
  card,
  members,
  canEdit,
  onClose,
  docId,
}: {
  card: BoardCardDTO;
  members: MemberDTO[];
  canEdit: boolean;
  onClose: () => void;
  docId: string;
}) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description ?? '');
  const [label, setLabel] = useState('');

  async function patch(input: UpdateCardInput) {
    try {
      await api(`/board/cards/${card.id}`, { method: 'PATCH', body: input });
      await qc.invalidateQueries({ queryKey: qk.board(docId) });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="sr-only">Card details</DialogTitle>
          <Input
            value={title}
            disabled={!canEdit}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => title.trim() && title !== card.title && void patch({ title: title.trim() })}
            className="h-auto border-0 px-0 text-lg font-semibold shadow-none focus-visible:ring-0"
            aria-label="Card title"
          />
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Assignee</Label>
            <NativeSelect
              className="w-full"
              disabled={!canEdit}
              value={card.assigneeId ?? ''}
              onChange={(e) => void patch({ assigneeId: e.target.value || null })}
            >
              <option value="">Unassigned</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label>Due date</Label>
            <Input
              type="date"
              disabled={!canEdit}
              defaultValue={card.dueDate ? card.dueDate.slice(0, 10) : ''}
              onChange={(e) =>
                void patch({
                  dueDate: e.target.value ? new Date(`${e.target.value}T12:00:00Z`).toISOString() : null,
                })
              }
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label>Labels</Label>
          <div className="flex flex-wrap items-center gap-1.5">
            {card.labels.map((l) => (
              <span
                key={l}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
                  labelClass(l),
                )}
              >
                {l}
                {canEdit && (
                  <button
                    onClick={() => void patch({ labels: card.labels.filter((x) => x !== l) })}
                    aria-label={`Remove ${l}`}
                  >
                    <X className="size-3" />
                  </button>
                )}
              </span>
            ))}
            {canEdit && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const l = label.trim().slice(0, 30);
                  if (l && !card.labels.includes(l)) void patch({ labels: [...card.labels, l] });
                  setLabel('');
                }}
              >
                <Input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Add label…"
                  className="h-7 w-28 text-xs"
                />
              </form>
            )}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label>Description</Label>
          <Textarea
            rows={5}
            disabled={!canEdit}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() =>
              description !== (card.description ?? '') && void patch({ description: description || null })
            }
            placeholder="Add more detail…"
          />
        </div>
        {canEdit && (
          <div className="flex justify-end">
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={async () => {
                await api(`/board/cards/${card.id}`, { method: 'DELETE' }).catch((err: unknown) =>
                  toast.error(errorMessage(err)),
                );
                await qc.invalidateQueries({ queryKey: qk.board(docId) });
                onClose();
              }}
            >
              <Trash2 /> Delete card
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function KanbanBoard({ docId, workspaceId }: { docId: string; workspaceId: string }) {
  const { data, isLoading } = useBoard(docId);
  const { data: members = [] } = useMembers(workspaceId);
  const qc = useQueryClient();
  const [dragCard, setDragCard] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ columnId: string; beforeId: string | null } | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [openCard, setOpenCard] = useState<string | null>(null);
  const [newColumn, setNewColumn] = useState('');
  const canEdit = (data?.role as DocRole | undefined) === 'EDITOR';
  const memberById = new Map(members.map((m) => [m.userId, m]));
  const board = data?.board;

  async function moveCard(cardId: string, columnId: string, beforeId: string | null) {
    if (!board) return;
    const prev = qc.getQueryData<{ board: BoardDTO; role: DocRole }>(qk.board(docId));
    // Optimistic: compute the same fractional position the server will.
    qc.setQueryData<{ board: BoardDTO; role: DocRole }>(qk.board(docId), (old) => {
      if (!old) return old;
      const card = old.board.columns.flatMap((c) => c.cards).find((c) => c.id === cardId);
      if (!card) return old;
      const columns = old.board.columns.map((c) => ({ ...c, cards: c.cards.filter((x) => x.id !== cardId) }));
      const target = columns.find((c) => c.id === columnId)!;
      const idx = beforeId ? target.cards.findIndex((c) => c.id === beforeId) : target.cards.length;
      const before = idx > 0 ? target.cards[idx - 1]!.position : null;
      const after = idx >= 0 && idx < target.cards.length ? target.cards[idx]!.position : null;
      target.cards.splice(idx < 0 ? target.cards.length : idx, 0, {
        ...card,
        columnId,
        position: positionBetween(before, after),
      });
      return { ...old, board: { ...old.board, columns } };
    });
    try {
      await api(`/board/cards/${cardId}`, { method: 'PATCH', body: { columnId, beforeId } });
    } catch (err) {
      qc.setQueryData(qk.board(docId), prev);
      toast.error(errorMessage(err));
    } finally {
      void qc.invalidateQueries({ queryKey: qk.board(docId) });
    }
  }

  async function addCard(columnId: string) {
    const title = newTitle.trim();
    if (!title) return;
    setNewTitle('');
    try {
      await api(`/documents/${docId}/board/cards`, { body: { columnId, title } });
      await qc.invalidateQueries({ queryKey: qk.board(docId) });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  if (isLoading || !board) {
    return (
      <div className="flex gap-4 p-6">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-80 w-72" />
        ))}
      </div>
    );
  }

  const card = openCard ? board.columns.flatMap((c) => c.cards).find((c) => c.id === openCard) : undefined;

  return (
    <div className="flex h-full gap-4 overflow-x-auto p-6" data-testid="kanban">
      {board.columns.map((col) => (
        <div
          key={col.id}
          className={cn(
            'flex max-h-full w-72 shrink-0 flex-col rounded-xl bg-muted/60',
            dragCard && dropTarget?.columnId === col.id && 'ring-2 ring-primary/40',
          )}
          onDragOver={(e) => {
            if (!dragCard) return;
            e.preventDefault();
            if (dropTarget?.columnId !== col.id || dropTarget.beforeId !== null) {
              if (!(e.target as HTMLElement).closest('[data-card-id]'))
                setDropTarget({ columnId: col.id, beforeId: null });
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (dragCard && dropTarget) void moveCard(dragCard, dropTarget.columnId, dropTarget.beforeId);
            setDragCard(null);
            setDropTarget(null);
          }}
          data-testid="kanban-column"
        >
          <div className="flex items-center justify-between px-3 py-2.5">
            <span className="text-sm font-semibold">
              {col.title} <span className="ml-1 font-normal text-muted-foreground">{col.cards.length}</span>
            </span>
            {canEdit && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="rounded p-1 text-muted-foreground hover:bg-background"
                  aria-label="Column actions"
                >
                  <MoreHorizontal className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={async () => {
                      const title = prompt('Rename column', col.title)?.trim();
                      if (!title) return;
                      await api(`/board/columns/${col.id}`, { method: 'PATCH', body: { title } }).catch(
                        (err: unknown) => toast.error(errorMessage(err)),
                      );
                      void qc.invalidateQueries({ queryKey: qk.board(docId) });
                    }}
                  >
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    destructive
                    onSelect={async () => {
                      if (
                        col.cards.length &&
                        !confirm(`Delete “${col.title}” and its ${col.cards.length} cards?`)
                      )
                        return;
                      await api(`/board/columns/${col.id}`, { method: 'DELETE' }).catch((err: unknown) =>
                        toast.error(errorMessage(err)),
                      );
                      void qc.invalidateQueries({ queryKey: qk.board(docId) });
                    }}
                  >
                    <Trash2 /> Delete column
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          <div className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
            {col.cards.map((c) => {
              const assignee = c.assigneeId ? memberById.get(c.assigneeId) : undefined;
              const overdue = c.dueDate && new Date(c.dueDate).getTime() < Date.now();
              return (
                <div key={c.id}>
                  {dropTarget?.beforeId === c.id && <div className="mb-2 h-1 rounded bg-primary/60" />}
                  <div
                    data-card-id={c.id}
                    draggable={canEdit}
                    onDragStart={(e) => {
                      setDragCard(c.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragEnd={() => {
                      setDragCard(null);
                      setDropTarget(null);
                    }}
                    onDragOver={(e) => {
                      if (!dragCard || dragCard === c.id) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const before = e.clientY < rect.top + rect.height / 2;
                      const idx = col.cards.findIndex((x) => x.id === c.id);
                      const beforeId = before ? c.id : (col.cards[idx + 1]?.id ?? null);
                      if (dropTarget?.columnId !== col.id || dropTarget.beforeId !== beforeId)
                        setDropTarget({ columnId: col.id, beforeId });
                    }}
                    onClick={() => setOpenCard(c.id)}
                    className={cn(
                      'cursor-pointer rounded-lg border bg-card p-3 shadow-xs transition-shadow hover:shadow-md',
                      dragCard === c.id && 'opacity-40',
                    )}
                    data-testid="kanban-card"
                  >
                    {c.labels.length > 0 && (
                      <div className="mb-1.5 flex flex-wrap gap-1">
                        {c.labels.map((l) => (
                          <span
                            key={l}
                            className={cn(
                              'rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                              labelClass(l),
                            )}
                          >
                            {l}
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="text-sm">{c.title}</p>
                    {(assignee || c.dueDate || c.description) && (
                      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                        {c.dueDate && (
                          <span className={cn('flex items-center gap-1', overdue && 'text-destructive')}>
                            <Calendar className="size-3" />{' '}
                            {new Date(c.dueDate).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                            })}
                          </span>
                        )}
                        {c.description && <Tag className="size-3" aria-label="Has description" />}
                        {assignee && (
                          <Avatar
                            className="ml-auto"
                            name={assignee.user.name}
                            color={assignee.user.color}
                            src={assignee.user.avatarUrl}
                            size={20}
                          />
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {dropTarget?.columnId === col.id && dropTarget.beforeId === null && dragCard && (
              <div className="h-1 rounded bg-primary/60" />
            )}
          </div>
          {canEdit && (
            <div className="p-2 pt-0">
              {adding === col.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void addCard(col.id);
                  }}
                >
                  <Input
                    autoFocus
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    onBlur={() => !newTitle && setAdding(null)}
                    placeholder="Card title…"
                    data-testid="new-card-input"
                  />
                </form>
              ) : (
                <button
                  onClick={() => setAdding(col.id)}
                  className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-background hover:text-foreground"
                  data-testid="add-card"
                >
                  <Plus className="size-4" /> Add card
                </button>
              )}
            </div>
          )}
        </div>
      ))}
      {canEdit && (
        <form
          className="w-72 shrink-0"
          onSubmit={async (e) => {
            e.preventDefault();
            const title = newColumn.trim();
            if (!title) return;
            setNewColumn('');
            await api(`/documents/${docId}/board/columns`, { body: { title } }).catch((err: unknown) =>
              toast.error(errorMessage(err)),
            );
            void qc.invalidateQueries({ queryKey: qk.board(docId) });
          }}
        >
          <Input
            value={newColumn}
            onChange={(e) => setNewColumn(e.target.value)}
            placeholder="+ Add column"
            className="bg-muted/40"
          />
        </form>
      )}
      {card && (
        <CardDialog
          key={card.id}
          card={card}
          members={members}
          canEdit={canEdit}
          docId={docId}
          onClose={() => setOpenCard(null)}
        />
      )}
      {!canEdit && (
        <Badge variant="outline" className="fixed bottom-4 left-1/2 -translate-x-1/2">
          View only
        </Badge>
      )}
    </div>
  );
}
