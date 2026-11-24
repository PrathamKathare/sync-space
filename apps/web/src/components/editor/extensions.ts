import type { AnyExtension } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import type * as Y from 'yjs';
import type { SocketIOProvider } from '@syncspace/collab-client';

/** Field shared with the server (apps/api/src/realtime/yjs/content.ts PAGE_FIELD). */
export const PAGE_FIELD = 'default';

export function buildExtensions(opts: {
  doc: Y.Doc;
  provider?: SocketIOProvider;
  user?: { name: string; color: string };
  placeholder?: string;
}): AnyExtension[] {
  const exts: AnyExtension[] = [
    StarterKit.configure({
      // Yjs provides collaborative undo/redo (only your own changes are undone).
      undoRedo: false,
      heading: { levels: [1, 2, 3] },
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        protocols: ['http', 'https', 'mailto'],
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
      },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: true } }),
    Image.configure({ allowBase64: false, inline: false }),
    Placeholder.configure({
      placeholder: opts.placeholder ?? 'Start writing… Use the toolbar or Markdown shortcuts like # or -',
    }),
    Collaboration.configure({ document: opts.doc, field: PAGE_FIELD }),
  ];
  if (opts.provider && opts.user) {
    exts.push(CollaborationCaret.configure({ provider: opts.provider, user: opts.user }));
  }
  return exts;
}
