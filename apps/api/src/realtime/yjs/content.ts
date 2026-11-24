import * as Y from 'yjs';

/** Name of the XmlFragment used by Tiptap's Collaboration extension. */
export const PAGE_FIELD = 'default';
/** Whiteboard shapes live in this Y.Map (id → shape). */
export const WHITEBOARD_FIELD = 'shapes';

type Inline = string | { text: string; marks?: Record<string, Record<string, unknown>> };
export type Block =
  | { type: 'heading'; level: 1 | 2 | 3; content: Inline[] }
  | { type: 'paragraph'; content: Inline[] }
  | { type: 'bulletList'; items: Inline[][] }
  | { type: 'blockquote'; content: Inline[] };

function textNode(content: Inline[]): Y.XmlText {
  const t = new Y.XmlText();
  let offset = 0;
  for (const part of content) {
    const text = typeof part === 'string' ? part : part.text;
    const marks = typeof part === 'string' ? undefined : part.marks;
    t.insert(offset, text, marks ?? {});
    offset += text.length;
  }
  return t;
}

function paragraph(content: Inline[]): Y.XmlElement {
  const p = new Y.XmlElement('paragraph');
  p.insert(0, [textNode(content)]);
  return p;
}

/** Builds ProseMirror-compatible Yjs content (as y-prosemirror would) without a ProseMirror schema. */
export function buildPageState(blocks: Block[]): Uint8Array {
  const doc = new Y.Doc();
  const frag = doc.getXmlFragment(PAGE_FIELD);
  const nodes: Y.XmlElement[] = blocks.map((b) => {
    switch (b.type) {
      case 'heading': {
        const h = new Y.XmlElement('heading');
        h.setAttribute('level', b.level as unknown as string);
        h.insert(0, [textNode(b.content)]);
        return h;
      }
      case 'paragraph':
        return paragraph(b.content);
      case 'blockquote': {
        const q = new Y.XmlElement('blockquote');
        q.insert(0, [paragraph(b.content)]);
        return q;
      }
      case 'bulletList': {
        const ul = new Y.XmlElement('bulletList');
        ul.insert(
          0,
          b.items.map((item) => {
            const li = new Y.XmlElement('listItem');
            li.insert(0, [paragraph(item)]);
            return li;
          }),
        );
        return ul;
      }
    }
  });
  frag.insert(0, nodes);
  const state = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return state;
}

const BLOCK_NODES = new Set([
  'paragraph',
  'heading',
  'listItem',
  'blockquote',
  'codeBlock',
  'tableCell',
  'tableHeader',
  'taskItem',
]);

function walk(node: Y.XmlElement | Y.XmlFragment | Y.XmlText, out: string[]): void {
  if (node instanceof Y.XmlText) {
    out.push(
      node
        .toDelta()
        .map((d: { insert: unknown }) => (typeof d.insert === 'string' ? d.insert : ''))
        .join(''),
    );
    return;
  }
  const isBlock = node instanceof Y.XmlElement && BLOCK_NODES.has(node.nodeName);
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlText || child instanceof Y.XmlElement) walk(child, out);
  }
  if (isBlock) out.push('\n');
}

/** Plain text of a page (for search indexing / previews). */
export function extractPageText(doc: Y.Doc): string {
  const out: string[] = [];
  walk(doc.getXmlFragment(PAGE_FIELD), out);
  return out
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Text content of whiteboard sticky notes / text shapes. */
export function extractWhiteboardText(doc: Y.Doc): string {
  const shapes = doc.getMap<Y.Map<unknown>>(WHITEBOARD_FIELD);
  const out: string[] = [];
  shapes.forEach((shape) => {
    const text = shape instanceof Y.Map ? shape.get('text') : undefined;
    if (typeof text === 'string' && text.trim()) out.push(text.trim());
  });
  return out.join('\n');
}

export function extractText(doc: Y.Doc, type: 'PAGE' | 'WHITEBOARD' | 'BOARD'): string {
  if (type === 'WHITEBOARD') return extractWhiteboardText(doc);
  if (type === 'PAGE') return extractPageText(doc);
  return '';
}

/**
 * Restores `source` content into the live `target` doc as a *new* change: the target's content is
 * replaced by clones of the source's content inside one transaction. History is preserved because
 * this is an ordinary forward update, not a rewrite of the update log.
 */
export function replaceContent(
  target: Y.Doc,
  source: Y.Doc,
  type: 'PAGE' | 'WHITEBOARD',
  origin: unknown,
): void {
  target.transact(() => {
    if (type === 'PAGE') {
      const dst = target.getXmlFragment(PAGE_FIELD);
      const src = source.getXmlFragment(PAGE_FIELD);
      if (dst.length > 0) dst.delete(0, dst.length);
      const clones = src.toArray().map((n) => (n as Y.XmlElement | Y.XmlText).clone());
      if (clones.length) dst.insert(0, clones);
    } else {
      const dst = target.getMap<Y.Map<unknown>>(WHITEBOARD_FIELD);
      const src = source.getMap<Y.Map<unknown>>(WHITEBOARD_FIELD);
      for (const key of [...dst.keys()]) dst.delete(key);
      src.forEach((shape, key) => {
        dst.set(key, shape instanceof Y.Map ? shape.clone() : shape);
      });
    }
  }, origin);
}
