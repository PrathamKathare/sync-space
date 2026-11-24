'use client';
import { useEffect, useImperativeHandle, useMemo, type Ref } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import type * as Y from 'yjs';
import type { SocketIOProvider } from '@syncspace/collab-client';
import { buildExtensions } from './extensions';
import { Toolbar } from './toolbar';

export interface PageEditorHandle {
  /** Selects the first occurrence of `text` (used to jump to a comment's anchor). */
  focusText: (text: string) => boolean;
}

function findTextRange(editor: Editor, text: string): { from: number; to: number } | null {
  if (!text) return null;
  let found: { from: number; to: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.isTextblock) {
      const content = node.textContent;
      const idx = content.indexOf(text.slice(0, 200));
      if (idx >= 0) {
        // Map character offset inside the textblock to a document position.
        let offset = 0;
        let start = -1;
        node.forEach((child, childOffset) => {
          if (start >= 0 || !child.isText) {
            offset += child.isText ? child.text!.length : 0;
            return;
          }
          const len = child.text!.length;
          if (idx >= offset && idx < offset + len) start = pos + 1 + childOffset + (idx - offset);
          offset += len;
        });
        if (start >= 0) found = { from: start, to: Math.min(start + text.length, pos + node.nodeSize - 1) };
      }
      return false;
    }
    return true;
  });
  return found;
}

export function PageEditor({
  doc,
  provider,
  user,
  editable,
  workspaceId,
  docId,
  onComment,
  ref,
}: {
  doc: Y.Doc;
  provider: SocketIOProvider;
  user: { name: string; color: string };
  editable: boolean;
  workspaceId: string;
  docId: string;
  onComment: (anchorText: string) => void;
  ref?: Ref<PageEditorHandle>;
}) {
  // Extensions are bound to this Y.Doc/provider; the caret label updates via awareness separately.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const extensions = useMemo(() => buildExtensions({ doc, provider, user }), [doc, provider]);
  const editor = useEditor(
    {
      immediatelyRender: false,
      extensions,
      editable,
      editorProps: {
        attributes: { class: 'prose-editor', 'data-testid': 'editor', spellcheck: 'true' },
      },
    },
    [extensions],
  );

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.commands.updateUser?.(user);
  }, [editor, user]);

  useImperativeHandle(
    ref,
    () => ({
      focusText: (text: string) => {
        if (!editor) return false;
        const r = findTextRange(editor, text);
        if (!r) return false;
        editor.chain().focus().setTextSelection(r).scrollIntoView().run();
        return true;
      },
    }),
    [editor],
  );

  if (!editor) return null;
  return (
    <div className="flex min-h-full flex-col">
      {editable && <Toolbar editor={editor} workspaceId={workspaceId} docId={docId} onComment={onComment} />}
      <div className="mx-auto w-full max-w-3xl px-8 pt-6">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

/** Read-only render of a historical version (no provider: purely local Y.Doc). */
export function ReadOnlyPage({ doc }: { doc: Y.Doc }) {
  const extensions = useMemo(() => buildExtensions({ doc, placeholder: 'This version is empty' }), [doc]);
  const editor = useEditor({ immediatelyRender: false, extensions, editable: false }, [extensions]);
  if (!editor) return null;
  return <EditorContent editor={editor} />;
}
