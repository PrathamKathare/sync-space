'use client';
import { useRef, useState } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import {
  Bold,
  Code,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  MessageSquarePlus,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Table,
  Underline,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Spinner } from '@/components/ui/misc';
import { Tooltip } from '@/components/ui/tooltip';
import { errorMessage } from '@/lib/api';
import { uploadFile } from '@/lib/queries';
import { cn } from '@/lib/utils';

function TB({
  active,
  disabled,
  onClick,
  label,
  children,
  testId,
}: {
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-pressed={active}
        data-testid={testId}
        className={cn(
          'flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40 [&_svg]:size-4',
          active && 'bg-accent text-foreground',
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

const Sep = () => <span className="mx-1 h-5 w-px bg-border" />;

export function Toolbar({
  editor,
  workspaceId,
  docId,
  onComment,
}: {
  editor: Editor;
  workspaceId: string;
  docId: string;
  onComment: (anchorText: string) => void;
}) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      codeBlock: e.isActive('codeBlock'),
      link: e.isActive('link'),
      table: e.isActive('table'),
      hasSelection: !e.state.selection.empty,
      canUndo: e.can().undo?.() ?? false,
      canRedo: e.can().redo?.() ?? false,
    }),
  });
  const [linkOpen, setLinkOpen] = useState(false);
  const [href, setHref] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const chain = () => editor.chain().focus();

  async function onImage(file: File) {
    setUploading(true);
    try {
      const att = await uploadFile(workspaceId, file, docId);
      chain().setImage({ src: att.url, alt: att.filename }).run();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div
      className="sticky top-0 z-10 flex flex-wrap items-center gap-0.5 border-b bg-background/95 px-4 py-1.5 backdrop-blur"
      role="toolbar"
      aria-label="Formatting"
    >
      <TB label="Undo (Ctrl+Z)" disabled={!s.canUndo} onClick={() => chain().undo().run()}>
        <Undo2 />
      </TB>
      <TB label="Redo (Ctrl+Shift+Z)" disabled={!s.canRedo} onClick={() => chain().redo().run()}>
        <Redo2 />
      </TB>
      <Sep />
      <TB label="Heading 1" active={s.h1} onClick={() => chain().toggleHeading({ level: 1 }).run()}>
        <Heading1 />
      </TB>
      <TB label="Heading 2" active={s.h2} onClick={() => chain().toggleHeading({ level: 2 }).run()}>
        <Heading2 />
      </TB>
      <TB label="Heading 3" active={s.h3} onClick={() => chain().toggleHeading({ level: 3 }).run()}>
        <Heading3 />
      </TB>
      <Sep />
      <TB label="Bold (Ctrl+B)" active={s.bold} onClick={() => chain().toggleBold().run()} testId="tb-bold">
        <Bold />
      </TB>
      <TB label="Italic (Ctrl+I)" active={s.italic} onClick={() => chain().toggleItalic().run()}>
        <Italic />
      </TB>
      <TB label="Underline (Ctrl+U)" active={s.underline} onClick={() => chain().toggleUnderline().run()}>
        <Underline />
      </TB>
      <TB label="Strikethrough" active={s.strike} onClick={() => chain().toggleStrike().run()}>
        <Strikethrough />
      </TB>
      <TB label="Inline code" active={s.code} onClick={() => chain().toggleCode().run()}>
        <Code />
      </TB>
      <Popover
        open={linkOpen}
        onOpenChange={(o) => {
          setLinkOpen(o);
          if (o) setHref((editor.getAttributes('link').href as string | undefined) ?? '');
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Link"
            onMouseDown={(e) => e.preventDefault()}
            className={cn(
              'flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-4',
              s.link && 'bg-accent text-foreground',
            )}
          >
            <Link2 />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-80 p-3" align="start">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const url = href.trim();
              if (!url) chain().extendMarkRange('link').unsetLink().run();
              else if (!/^(https?:\/\/|mailto:)/i.test(url) && /^[a-z]+:/i.test(url))
                toast.error('Only http(s) and mailto links are allowed');
              else
                chain()
                  .extendMarkRange('link')
                  .setLink({ href: /^[a-z]+:/i.test(url) ? url : `https://${url}` })
                  .run();
              setLinkOpen(false);
            }}
          >
            <Input
              autoFocus
              value={href}
              onChange={(e) => setHref(e.target.value)}
              placeholder="https://example.com"
            />
            <Button type="submit" size="sm">
              Save
            </Button>
          </form>
        </PopoverContent>
      </Popover>
      <Sep />
      <TB label="Bullet list" active={s.bullet} onClick={() => chain().toggleBulletList().run()}>
        <List />
      </TB>
      <TB label="Numbered list" active={s.ordered} onClick={() => chain().toggleOrderedList().run()}>
        <ListOrdered />
      </TB>
      <TB label="Checklist" active={s.task} onClick={() => chain().toggleTaskList().run()}>
        <ListChecks />
      </TB>
      <TB label="Quote" active={s.quote} onClick={() => chain().toggleBlockquote().run()}>
        <Quote />
      </TB>
      <TB label="Code block" active={s.codeBlock} onClick={() => chain().toggleCodeBlock().run()}>
        <Code2 />
      </TB>
      <TB label="Divider" onClick={() => chain().setHorizontalRule().run()}>
        <Minus />
      </TB>
      <Sep />
      <TB label="Insert image" disabled={uploading} onClick={() => fileRef.current?.click()}>
        {uploading ? <Spinner /> : <ImagePlus />}
      </TB>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void onImage(f);
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Table"
            className={cn(
              'flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-4',
              s.table && 'bg-accent text-foreground',
            )}
          >
            <Table />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem
            onSelect={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
          >
            Insert 3×3 table
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!s.table} onSelect={() => chain().addRowAfter().run()}>
            Add row below
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!s.table} onSelect={() => chain().addColumnAfter().run()}>
            Add column right
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!s.table} onSelect={() => chain().deleteRow().run()}>
            Delete row
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!s.table} onSelect={() => chain().deleteColumn().run()}>
            Delete column
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!s.table} onSelect={() => chain().toggleHeaderRow().run()}>
            Toggle header row
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive disabled={!s.table} onSelect={() => chain().deleteTable().run()}>
            Delete table
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="ml-auto" />
      <Button
        variant="ghost"
        size="sm"
        disabled={!s.hasSelection}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const { from, to } = editor.state.selection;
          onComment(editor.state.doc.textBetween(from, to, ' ').slice(0, 1000));
        }}
        data-testid="comment-selection"
      >
        <MessageSquarePlus /> Comment
      </Button>
    </div>
  );
}
