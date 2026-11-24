'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/misc';
import { useDocuments, useSearch } from '@/lib/queries';
import { cn, timeAgo } from '@/lib/utils';
import { DocIcon } from './doc-icon';

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Renders `<<match>>` markers from ts_headline as <mark> without using innerHTML. */
function Snippet({ text }: { text: string }) {
  // "a <<b>> c" splits into ["a ", "b", " c"]: odd indexes are matches.
  const parts = text.split(/<<|>>/);
  return (
    <span>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded bg-primary/20 px-0.5 text-foreground">
            {p}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </span>
  );
}

export function SearchDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [q, setQ] = useState('');
  const debounced = useDebounced(q, 200);
  const { data, isFetching } = useSearch(workspaceId, debounced);
  const { data: docs } = useDocuments(workspaceId);
  const router = useRouter();
  const [active, setActive] = useState(0);

  const results = useMemo(() => {
    if (debounced.trim()) return data ?? [];
    // Empty query: recently updated documents.
    return [...(docs ?? [])]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 8)
      .map((d) => ({
        id: d.id,
        title: d.title,
        type: d.type,
        icon: d.icon,
        snippet: null,
        updatedAt: d.updatedAt,
      }));
  }, [debounced, data, docs]);

  useEffect(() => setActive(0), [debounced]);
  useEffect(() => {
    if (!open) setQ('');
  }, [open]);

  function go(id: string) {
    onOpenChange(false);
    router.push(`/w/${workspaceId}/d/${id}`);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl gap-0 p-0" hideClose>
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex items-center gap-2 border-b px-4">
          <Search className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, results.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === 'Enter' && results[active]) go(results[active].id);
            }}
            placeholder="Search pages, boards and whiteboards…"
            className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            aria-label="Search"
          />
          {isFetching && <Spinner className="text-muted-foreground" />}
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-2">
          {!debounced.trim() && (
            <p className="px-2 pb-1 pt-1 text-xs font-medium text-muted-foreground">Recent</p>
          )}
          {results.length === 0 && debounced.trim() && !isFetching && (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              No results for “{debounced}”
            </p>
          )}
          {results.map((r, i) => (
            <button
              key={r.id}
              onMouseEnter={() => setActive(i)}
              onClick={() => go(r.id)}
              className={cn(
                'flex w-full items-start gap-3 rounded-md px-3 py-2 text-left',
                i === active && 'bg-accent',
              )}
            >
              <DocIcon type={r.type} icon={r.icon} className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{r.title || 'Untitled'}</div>
                {r.snippet && (
                  <div className="line-clamp-2 text-xs text-muted-foreground">
                    <Snippet text={r.snippet} />
                  </div>
                )}
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(r.updatedAt)}</span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
