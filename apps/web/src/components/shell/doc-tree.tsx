'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ChevronRight, Columns3, FileText, MoreHorizontal, PenTool, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { DocumentDTO, DocumentType } from '@syncspace/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { errorMessage } from '@/lib/api';
import { useCreateDocument, useMoveDocument, useTrashDocument } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { DocIcon } from './doc-icon';

interface Node {
  doc: DocumentDTO;
  children: Node[];
}

/** Builds the visible tree; docs whose parent is not visible to this user (guests) become roots. */
function buildTree(docs: DocumentDTO[]): Node[] {
  const byId = new Map(docs.map((d) => [d.id, { doc: d, children: [] as Node[] }]));
  const roots: Node[] = [];
  for (const n of byId.values()) {
    const parent = n.doc.parentId ? byId.get(n.doc.parentId) : undefined;
    (parent ? parent.children : roots).push(n);
  }
  const sort = (list: Node[]) => {
    list.sort((a, b) => a.doc.position - b.doc.position);
    list.forEach((n) => sort(n.children));
  };
  sort(roots);
  return roots;
}

type DropMode = 'before' | 'inside';

export function DocTree({
  workspaceId,
  docs,
  canCreateRoot,
}: {
  workspaceId: string;
  docs: DocumentDTO[];
  canCreateRoot: boolean;
}) {
  const tree = useMemo(() => buildTree(docs), [docs]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; mode: DropMode } | null>(null);
  const params = useParams<{ docId?: string }>();
  const router = useRouter();
  const create = useCreateDocument(workspaceId);
  const move = useMoveDocument(workspaceId);
  const trash = useTrashDocument(workspaceId);
  const byId = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);

  async function createDoc(type: DocumentType, parentId: string | null) {
    try {
      const doc = await create.mutateAsync({
        type,
        parentId,
        title: type === 'PAGE' ? 'Untitled' : type === 'BOARD' ? 'Untitled board' : 'Untitled whiteboard',
      });
      if (parentId) setExpanded((e) => ({ ...e, [parentId]: true }));
      router.push(`/w/${workspaceId}/d/${doc.id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  function isDescendant(candidate: string, ancestor: string): boolean {
    let cur = byId.get(candidate)?.parentId ?? null;
    while (cur) {
      if (cur === ancestor) return true;
      cur = byId.get(cur)?.parentId ?? null;
    }
    return false;
  }

  async function onDrop(target: DocumentDTO, mode: DropMode) {
    const id = dragId;
    setDragId(null);
    setDrop(null);
    if (!id || id === target.id || isDescendant(target.id, id)) return;
    try {
      if (mode === 'inside') {
        await move.mutateAsync({ id, parentId: target.id, beforeId: null });
        setExpanded((e) => ({ ...e, [target.id]: true }));
      } else {
        await move.mutateAsync({ id, parentId: target.parentId, beforeId: target.id });
      }
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  const renderNode = (node: Node, depth: number) => {
    const { doc } = node;
    const open = expanded[doc.id] ?? false;
    const active = params.docId === doc.id;
    const editable = doc.role === 'EDITOR';
    return (
      <div key={doc.id}>
        <div
          draggable={editable}
          onDragStart={(e) => {
            setDragId(doc.id);
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragEnd={() => {
            setDragId(null);
            setDrop(null);
          }}
          onDragOver={(e) => {
            if (!dragId || dragId === doc.id) return;
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            setDrop({ id: doc.id, mode: e.clientY - rect.top < rect.height * 0.3 ? 'before' : 'inside' });
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (drop) void onDrop(doc, drop.mode);
          }}
          className={cn(
            'group relative flex h-7 items-center gap-1 rounded-md pr-1 text-sm transition-colors hover:bg-accent',
            active && 'bg-accent font-medium text-accent-foreground',
            drop?.id === doc.id && drop.mode === 'inside' && 'ring-2 ring-primary/50',
            dragId === doc.id && 'opacity-50',
          )}
          style={{ paddingLeft: 4 + depth * 14 }}
        >
          {drop?.id === doc.id && drop.mode === 'before' && (
            <span className="absolute inset-x-1 -top-px h-0.5 rounded bg-primary" />
          )}
          <button
            className={cn(
              'flex size-5 items-center justify-center rounded hover:bg-background/70',
              node.children.length === 0 && 'invisible',
            )}
            onClick={() => setExpanded((x) => ({ ...x, [doc.id]: !open }))}
            aria-label={open ? 'Collapse' : 'Expand'}
          >
            <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
          </button>
          <Link
            href={`/w/${workspaceId}/d/${doc.id}`}
            className="flex min-w-0 flex-1 items-center gap-2 py-1"
            data-testid="doc-link"
          >
            <DocIcon type={doc.type} icon={doc.icon} />
            <span className="truncate">{doc.title || 'Untitled'}</span>
          </Link>
          {editable && (
            <div className="flex items-center opacity-0 transition-opacity group-hover:opacity-100 data-[state=open]:opacity-100">
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="flex size-6 items-center justify-center rounded hover:bg-background/70"
                  aria-label="Page actions"
                >
                  <MoreHorizontal className="size-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onSelect={() => void createDoc('PAGE', doc.id)}>
                    <FileText /> Add sub-page
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void createDoc('WHITEBOARD', doc.id)}>
                    <PenTool /> Add whiteboard
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void createDoc('BOARD', doc.id)}>
                    <Columns3 /> Add board
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    destructive
                    onSelect={async () => {
                      try {
                        await trash.mutateAsync(doc.id);
                        toast.success('Moved to trash');
                        if (active) router.push(`/w/${workspaceId}`);
                      } catch (err) {
                        toast.error(errorMessage(err));
                      }
                    }}
                  >
                    <Trash2 /> Move to trash
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <button
                className="flex size-6 items-center justify-center rounded hover:bg-background/70"
                onClick={() => void createDoc('PAGE', doc.id)}
                aria-label="Add sub-page"
              >
                <Plus className="size-3.5" />
              </button>
            </div>
          )}
        </div>
        {open && node.children.map((c) => renderNode(c, depth + 1))}
      </div>
    );
  };

  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between px-2 pb-1 pt-3">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Pages</span>
        {canCreateRoot && (
          <DropdownMenu>
            <DropdownMenuTrigger
              className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="New"
            >
              <Plus className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void createDoc('PAGE', null)} data-testid="new-page">
                <FileText /> New page
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void createDoc('WHITEBOARD', null)}>
                <PenTool /> New whiteboard
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void createDoc('BOARD', null)}>
                <Columns3 /> New Kanban board
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {tree.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">No pages yet.</p>}
      {tree.map((n) => renderNode(n, 0))}
      {dragId && (
        <div
          className="mx-1 mt-1 rounded-md border border-dashed px-2 py-1.5 text-xs text-muted-foreground"
          onDragOver={(e) => e.preventDefault()}
          onDrop={async (e) => {
            e.preventDefault();
            const id = dragId;
            setDragId(null);
            setDrop(null);
            if (id)
              await move
                .mutateAsync({ id, parentId: null, beforeId: null })
                .catch((err: unknown) => toast.error(errorMessage(err)));
          }}
        >
          Drop here to move to top level
        </div>
      )}
    </div>
  );
}
