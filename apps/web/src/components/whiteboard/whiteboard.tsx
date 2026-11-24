'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import {
  ArrowUpRight,
  Circle,
  Eraser,
  Hand,
  MousePointer2,
  Pencil,
  Redo2,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { SocketIOProvider } from '@syncspace/collab-client';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/** Must match apps/api/src/realtime/yjs/content.ts WHITEBOARD_FIELD. */
const FIELD = 'shapes';
const LOCAL = Symbol('whiteboard-local');

type ShapeType = 'path' | 'rect' | 'ellipse' | 'arrow' | 'note' | 'text';
type Tool = 'select' | 'hand' | 'pen' | 'rect' | 'ellipse' | 'arrow' | 'note' | 'text' | 'eraser';

interface Shape {
  id: string;
  type: ShapeType;
  x: number;
  y: number;
  w: number;
  h: number;
  points: number[];
  color: string;
  stroke: number;
  text: string;
  z: number;
}

/** 'ink' renders as the viewer's foreground colour, so it is visible in light and dark themes. */
const COLORS = ['ink', '#e11d48', '#ea580c', '#ca8a04', '#16a34a', '#2563eb', '#9333ea'];
const NOTE_COLORS: Record<string, string> = {
  ink: '#fef3c7',
  '#e11d48': '#ffe4e6',
  '#ea580c': '#ffedd5',
  '#ca8a04': '#fef9c3',
  '#16a34a': '#dcfce7',
  '#2563eb': '#dbeafe',
  '#9333ea': '#f3e8ff',
};

function readShape(id: string, m: Y.Map<unknown>): Shape {
  return {
    id,
    type: (m.get('type') as ShapeType) ?? 'rect',
    x: (m.get('x') as number) ?? 0,
    y: (m.get('y') as number) ?? 0,
    w: (m.get('w') as number) ?? 0,
    h: (m.get('h') as number) ?? 0,
    points: (m.get('points') as number[]) ?? [],
    color: (m.get('color') as string) ?? COLORS[0]!,
    stroke: (m.get('stroke') as number) ?? 2,
    text: (m.get('text') as string) ?? '',
    z: (m.get('z') as number) ?? 0,
  };
}

const paint = (c: string) => (c === 'ink' ? 'var(--foreground)' : c);
const tint = (c: string) =>
  c === 'ink' ? 'color-mix(in oklch, var(--foreground) 7%, transparent)' : `${c}14`;

function pathD(points: number[]): string {
  if (points.length < 2) return '';
  if (points.length === 2) return `M ${points[0]} ${points[1]} l 0.1 0.1`;
  let d = `M ${points[0]} ${points[1]}`;
  for (let i = 2; i < points.length - 2; i += 2) {
    const mx = (points[i]! + points[i + 2]!) / 2;
    const my = (points[i + 1]! + points[i + 3]!) / 2;
    d += ` Q ${points[i]} ${points[i + 1]} ${mx} ${my}`;
  }
  d += ` L ${points[points.length - 2]} ${points[points.length - 1]}`;
  return d;
}

function normRect(s: Shape) {
  return { x: Math.min(s.x, s.x + s.w), y: Math.min(s.y, s.y + s.h), w: Math.abs(s.w), h: Math.abs(s.h) };
}

interface RemotePointer {
  clientId: number;
  name: string;
  color: string;
  x: number;
  y: number;
}

export function WhiteboardView({
  doc,
  provider,
  readOnly = false,
}: {
  doc: Y.Doc;
  provider?: SocketIOProvider;
  readOnly?: boolean;
}) {
  const shapesMap = useMemo(() => doc.getMap<Y.Map<unknown>>(FIELD), [doc]);
  const undo = useMemo(
    () => new Y.UndoManager(shapesMap, { trackedOrigins: new Set([LOCAL]), captureTimeout: 300 }),
    [shapesMap],
  );
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [tool, setTool] = useState<Tool>(readOnly ? 'hand' : 'pen');
  const [color, setColor] = useState(COLORS[0]!);
  const [stroke, setStroke] = useState(3);
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 });
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [pointers, setPointers] = useState<RemotePointer[]>([]);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<
    | { kind: 'draw'; id: string; points: number[]; sx: number; sy: number }
    | { kind: 'move'; id: string; lastX: number; lastY: number }
    | { kind: 'pan'; startX: number; startY: number; vx: number; vy: number }
    | { kind: 'erase' }
    | null
  >(null);
  const raf = useRef<number | null>(null);

  // Mirror the Y.Map into React state.
  useEffect(() => {
    const sync = () => {
      const list: Shape[] = [];
      shapesMap.forEach((m, id) => {
        if (m instanceof Y.Map) list.push(readShape(id, m));
      });
      list.sort((a, b) => a.z - b.z);
      setShapes(list);
    };
    sync();
    shapesMap.observeDeep(sync);
    return () => shapesMap.unobserveDeep(sync);
  }, [shapesMap]);

  useEffect(() => () => undo.destroy(), [undo]);

  // Remote pointers via awareness.
  useEffect(() => {
    if (!provider) return;
    const aw = provider.awareness;
    const update = () => {
      const list: RemotePointer[] = [];
      aw.getStates().forEach((state, clientId) => {
        if (clientId === doc.clientID) return;
        const p = state.pointer as { x: number; y: number } | undefined;
        const u = state.user as { name: string; color: string } | undefined;
        if (p && u) list.push({ clientId, name: u.name, color: u.color, x: p.x, y: p.y });
      });
      setPointers(list);
    };
    update();
    aw.on('change', update);
    return () => aw.off('change', update);
  }, [provider, doc]);

  const toCanvas = useCallback(
    (clientX: number, clientY: number) => {
      const rect = svgRef.current!.getBoundingClientRect();
      return { x: (clientX - rect.left - view.x) / view.zoom, y: (clientY - rect.top - view.y) / view.zoom };
    },
    [view],
  );

  const transact = (fn: () => void) => doc.transact(fn, LOCAL);

  function addShape(partial: Partial<Shape> & { type: ShapeType; x: number; y: number }): string {
    const id = crypto.randomUUID();
    transact(() => {
      const m = new Y.Map<unknown>();
      const s: Shape = { id, w: 0, h: 0, points: [], color, stroke, text: '', z: Date.now(), ...partial };
      for (const [k, v] of Object.entries(s)) if (k !== 'id') m.set(k, v);
      shapesMap.set(id, m);
    });
    return id;
  }

  function updateShape(id: string, patch: Partial<Shape>) {
    const m = shapesMap.get(id);
    if (!m) return;
    transact(() => {
      for (const [k, v] of Object.entries(patch)) m.set(k, v);
    });
  }

  function removeShape(id: string) {
    transact(() => shapesMap.delete(id));
  }

  const hitId = (target: EventTarget | null): string | null => {
    const el = (target as Element | null)?.closest?.('[data-shape-id]');
    return el?.getAttribute('data-shape-id') ?? null;
  };

  function onPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if (editing) return;
    // Suppress the compatibility mousedown: its default focus change would blur a just-opened editor.
    e.preventDefault();
    const p = toCanvas(e.clientX, e.clientY);
    const panning = tool === 'hand' || e.button === 1 || (e.button === 0 && e.altKey) || readOnly;
    svgRef.current?.setPointerCapture(e.pointerId);
    if (panning) {
      drag.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, vx: view.x, vy: view.y };
      return;
    }
    const hit = hitId(e.target);
    switch (tool) {
      case 'select':
        setSelected(hit);
        if (hit) drag.current = { kind: 'move', id: hit, lastX: p.x, lastY: p.y };
        else drag.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, vx: view.x, vy: view.y };
        break;
      case 'eraser':
        drag.current = { kind: 'erase' };
        if (hit) removeShape(hit);
        break;
      case 'pen': {
        const id = addShape({ type: 'path', x: 0, y: 0, points: [p.x, p.y] });
        drag.current = { kind: 'draw', id, points: [p.x, p.y], sx: p.x, sy: p.y };
        break;
      }
      case 'rect':
      case 'ellipse': {
        const id = addShape({ type: tool, x: p.x, y: p.y });
        drag.current = { kind: 'draw', id, points: [], sx: p.x, sy: p.y };
        break;
      }
      case 'arrow': {
        const id = addShape({ type: 'arrow', x: 0, y: 0, points: [p.x, p.y, p.x, p.y] });
        drag.current = { kind: 'draw', id, points: [p.x, p.y], sx: p.x, sy: p.y };
        break;
      }
      case 'note': {
        const id = addShape({ type: 'note', x: p.x - 80, y: p.y - 60, w: 160, h: 120, color });
        setTool('select');
        setSelected(id);
        setTimeout(() => setEditing(id), 0);
        break;
      }
      case 'text': {
        const id = addShape({ type: 'text', x: p.x, y: p.y - 14, w: 240, h: 32, color });
        setTool('select');
        setSelected(id);
        setTimeout(() => setEditing(id), 0);
        break;
      }
    }
  }

  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    const p = toCanvas(e.clientX, e.clientY);
    provider?.awareness.setLocalStateField('pointer', { x: Math.round(p.x), y: Math.round(p.y) });
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'pan') {
      setView((v) => ({ ...v, x: d.vx + e.clientX - d.startX, y: d.vy + e.clientY - d.startY }));
    } else if (d.kind === 'erase') {
      const hit = hitId(document.elementFromPoint(e.clientX, e.clientY));
      if (hit) removeShape(hit);
    } else if (d.kind === 'move') {
      const dx = p.x - d.lastX;
      const dy = p.y - d.lastY;
      d.lastX = p.x;
      d.lastY = p.y;
      const s = shapes.find((x) => x.id === d.id);
      if (!s) return;
      if (s.type === 'path' || s.type === 'arrow') {
        updateShape(s.id, { points: s.points.map((v, i) => v + (i % 2 === 0 ? dx : dy)) });
        s.points = s.points.map((v, i) => v + (i % 2 === 0 ? dx : dy));
      } else {
        updateShape(s.id, { x: s.x + dx, y: s.y + dy });
        s.x += dx;
        s.y += dy;
      }
    } else if (d.kind === 'draw') {
      const s = shapes.find((x) => x.id === d.id);
      if (tool === 'pen') {
        d.points.push(Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10);
        // Throttle CRDT writes to one per frame.
        if (raf.current === null) {
          raf.current = requestAnimationFrame(() => {
            raf.current = null;
            updateShape(d.id, { points: [...d.points] });
          });
        }
      } else if (tool === 'arrow') {
        updateShape(d.id, { points: [d.sx, d.sy, p.x, p.y] });
      } else if (s || tool === 'rect' || tool === 'ellipse') {
        let w = p.x - d.sx;
        let h = p.y - d.sy;
        if (e.shiftKey) {
          const m = Math.max(Math.abs(w), Math.abs(h));
          w = Math.sign(w) * m;
          h = Math.sign(h) * m;
        }
        updateShape(d.id, { w, h });
      }
    }
  }

  function onPointerUp() {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'draw') {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
      raf.current = null;
      if (tool === 'pen') updateShape(d.id, { points: [...d.points] });
      const s = shapesMap.get(d.id);
      if (s && (tool === 'rect' || tool === 'ellipse')) {
        const shape = readShape(d.id, s);
        // A click without dragging still produces a usable shape.
        if (Math.abs(shape.w) < 4 && Math.abs(shape.h) < 4) updateShape(d.id, { w: 120, h: 80 });
        else {
          const r = normRect(shape);
          updateShape(d.id, r);
        }
      }
    }
  }

  function onWheel(e: React.WheelEvent<SVGSVGElement>) {
    const rect = svgRef.current!.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * 0.0015);
      setView((v) => {
        const zoom = Math.min(4, Math.max(0.2, v.zoom * factor));
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        return { zoom, x: mx - ((mx - v.x) / v.zoom) * zoom, y: my - ((my - v.y) / v.zoom) * zoom };
      });
    } else {
      setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    }
  }

  // Keyboard: delete, undo/redo, tool shortcuts.
  useEffect(() => {
    if (readOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if (editing || (e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable="true"]'))
        return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) undo.redo();
        else undo.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        undo.redo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        removeShape(selected);
        setSelected(null);
      } else if (!mod) {
        const map: Record<string, Tool> = {
          v: 'select',
          h: 'hand',
          p: 'pen',
          r: 'rect',
          o: 'ellipse',
          a: 'arrow',
          n: 'note',
          t: 'text',
          e: 'eraser',
        };
        const t = map[e.key.toLowerCase()];
        if (t) setTool(t);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, editing, selected, undo]);

  // Clear our pointer when leaving.
  useEffect(() => () => provider?.awareness.setLocalStateField('pointer', null), [provider]);

  const tools: { id: Tool; icon: typeof Pencil; label: string }[] = [
    { id: 'select', icon: MousePointer2, label: 'Select & move (V)' },
    { id: 'hand', icon: Hand, label: 'Pan (H, or Alt+drag)' },
    { id: 'pen', icon: Pencil, label: 'Pen (P)' },
    { id: 'rect', icon: Square, label: 'Rectangle (R)' },
    { id: 'ellipse', icon: Circle, label: 'Ellipse (O)' },
    { id: 'arrow', icon: ArrowUpRight, label: 'Arrow (A)' },
    { id: 'note', icon: StickyNote, label: 'Sticky note (N)' },
    { id: 'text', icon: Type, label: 'Text (T)' },
    { id: 'eraser', icon: Eraser, label: 'Eraser (E)' },
  ];

  const editingShape = shapes.find((s) => s.id === editing);

  return (
    <div
      className="relative h-full w-full select-none overflow-hidden bg-[radial-gradient(circle,var(--border)_1px,transparent_1px)] [background-size:24px_24px]"
      data-testid="whiteboard"
    >
      <svg
        ref={svgRef}
        className={cn(
          'h-full w-full touch-none',
          tool === 'hand' || readOnly
            ? 'cursor-grab'
            : tool === 'select'
              ? 'cursor-default'
              : 'cursor-crosshair',
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => provider?.awareness.setLocalStateField('pointer', null)}
        onWheel={onWheel}
        onDoubleClick={(e) => {
          const id = hitId(e.target);
          const s = shapes.find((x) => x.id === id);
          if (!readOnly && s && (s.type === 'note' || s.type === 'text')) setEditing(s.id);
        }}
      >
        <defs>
          <marker
            id="arrowhead"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
          </marker>
        </defs>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
          {shapes.map((s) => {
            const sel = selected === s.id && !readOnly;
            const common = { 'data-shape-id': s.id } as Record<string, string>;
            switch (s.type) {
              case 'path':
                return (
                  <g key={s.id} {...common}>
                    <path
                      d={pathD(s.points)}
                      stroke="transparent"
                      strokeWidth={Math.max(12, s.stroke + 8)}
                      fill="none"
                    />
                    <path
                      d={pathD(s.points)}
                      stroke={paint(s.color)}
                      strokeWidth={s.stroke}
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className={cn(sel && 'drop-shadow-[0_0_3px_var(--ring)]')}
                    />
                  </g>
                );
              case 'arrow': {
                const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = s.points;
                return (
                  <g key={s.id} {...common}>
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={14} />
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={paint(s.color)}
                      strokeWidth={s.stroke}
                      markerEnd="url(#arrowhead)"
                      strokeLinecap="round"
                      className={cn(sel && 'drop-shadow-[0_0_3px_var(--ring)]')}
                    />
                  </g>
                );
              }
              case 'rect': {
                const r = normRect(s);
                return (
                  <rect
                    key={s.id}
                    {...common}
                    x={r.x}
                    y={r.y}
                    width={r.w}
                    height={r.h}
                    rx={6}
                    stroke={paint(s.color)}
                    strokeWidth={s.stroke}
                    fill={tint(s.color)}
                    strokeDasharray={sel ? '6 4' : undefined}
                  />
                );
              }
              case 'ellipse': {
                const r = normRect(s);
                return (
                  <ellipse
                    key={s.id}
                    {...common}
                    cx={r.x + r.w / 2}
                    cy={r.y + r.h / 2}
                    rx={r.w / 2}
                    ry={r.h / 2}
                    stroke={paint(s.color)}
                    strokeWidth={s.stroke}
                    fill={tint(s.color)}
                    strokeDasharray={sel ? '6 4' : undefined}
                  />
                );
              }
              case 'note':
                return (
                  <g key={s.id} {...common}>
                    <rect
                      x={s.x}
                      y={s.y}
                      width={s.w}
                      height={s.h}
                      rx={4}
                      fill={NOTE_COLORS[s.color] ?? '#fef3c7'}
                      stroke={sel ? 'var(--ring)' : 'rgba(0,0,0,0.08)'}
                      strokeWidth={sel ? 2 : 1}
                      filter="drop-shadow(0 2px 3px rgba(0,0,0,0.12))"
                    />
                    {editing !== s.id && (
                      <foreignObject
                        x={s.x + 8}
                        y={s.y + 8}
                        width={s.w - 16}
                        height={s.h - 16}
                        pointerEvents="none"
                      >
                        <div className="h-full overflow-hidden whitespace-pre-wrap break-words text-[13px] leading-snug text-neutral-800">
                          {s.text || (readOnly ? '' : 'Double-click to edit')}
                        </div>
                      </foreignObject>
                    )}
                  </g>
                );
              case 'text':
                return (
                  <g key={s.id} {...common}>
                    <rect
                      x={s.x - 4}
                      y={s.y - 2}
                      width={s.w}
                      height={s.h}
                      fill="transparent"
                      stroke={sel ? 'var(--ring)' : 'none'}
                      strokeDasharray="4 3"
                    />
                    {editing !== s.id && (
                      <text x={s.x} y={s.y + 22} fill={paint(s.color)} fontSize={20} fontWeight={500}>
                        {s.text || (readOnly ? '' : 'Text')}
                      </text>
                    )}
                  </g>
                );
            }
          })}
          {editingShape && (
            <foreignObject
              x={editingShape.x + (editingShape.type === 'note' ? 6 : -4)}
              y={editingShape.y + (editingShape.type === 'note' ? 6 : 0)}
              width={editingShape.w - (editingShape.type === 'note' ? 12 : 0)}
              height={editingShape.type === 'note' ? editingShape.h - 12 : 40}
            >
              <textarea
                autoFocus
                defaultValue={editingShape.text}
                className={cn(
                  'h-full w-full resize-none bg-transparent outline-none',
                  editingShape.type === 'note'
                    ? 'text-[13px] leading-snug text-neutral-800'
                    : 'text-xl font-medium',
                )}
                style={editingShape.type === 'text' ? { color: paint(editingShape.color) } : undefined}
                onPointerDown={(e) => e.stopPropagation()}
                onBlur={(e) => {
                  const text = e.target.value.slice(0, 2000);
                  if (editingShape.type === 'text' && !text.trim()) removeShape(editingShape.id);
                  else
                    updateShape(editingShape.id, {
                      text,
                      ...(editingShape.type === 'text' ? { w: Math.max(60, text.length * 11 + 16) } : {}),
                    });
                  setEditing(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey)))
                    (e.target as HTMLTextAreaElement).blur();
                }}
              />
            </foreignObject>
          )}
          {pointers.map((p) => (
            <g
              key={p.clientId}
              transform={`translate(${p.x} ${p.y}) scale(${1 / view.zoom})`}
              pointerEvents="none"
            >
              <path
                d="M0 0 L0 16 L4.5 12 L8 19 L10.5 18 L7 11 L13 11 Z"
                fill={p.color}
                stroke="white"
                strokeWidth={1.2}
              />
              <foreignObject x={12} y={14} width={160} height={24}>
                <span
                  className="inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold text-white"
                  style={{ backgroundColor: p.color }}
                >
                  {p.name}
                </span>
              </foreignObject>
            </g>
          ))}
        </g>
      </svg>

      {!readOnly && (
        <div
          className="absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-1 rounded-xl border bg-background/95 p-1 shadow-lg backdrop-blur"
          role="toolbar"
          aria-label="Whiteboard tools"
        >
          {tools.map((t) => (
            <Tooltip key={t.id} content={t.label} side="bottom">
              <button
                onClick={() => setTool(t.id)}
                aria-label={t.label}
                aria-pressed={tool === t.id}
                data-testid={`wb-tool-${t.id}`}
                className={cn(
                  'flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-4',
                  tool === t.id &&
                    'bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground',
                )}
              >
                <t.icon />
              </button>
            </Tooltip>
          ))}
          <span className="mx-1 h-6 w-px bg-border" />
          {COLORS.map((c) => (
            <button
              key={c}
              onClick={() => {
                setColor(c);
                if (selected) updateShape(selected, { color: c });
              }}
              aria-label={`Color ${c}`}
              className={cn(
                'size-5 rounded-full ring-offset-2 ring-offset-background',
                color === c && 'ring-2 ring-ring',
              )}
              style={{ backgroundColor: paint(c) }}
            />
          ))}
          <span className="mx-1 h-6 w-px bg-border" />
          {[2, 4, 8].map((w) => (
            <button
              key={w}
              onClick={() => setStroke(w)}
              aria-label={`Stroke ${w}`}
              className={cn(
                'flex size-8 items-center justify-center rounded-lg hover:bg-accent',
                stroke === w && 'bg-accent',
              )}
            >
              <span className="rounded-full bg-foreground" style={{ width: w + 2, height: w + 2 }} />
            </button>
          ))}
          <span className="mx-1 h-6 w-px bg-border" />
          <Tooltip content="Undo (Ctrl+Z)" side="bottom">
            <button
              onClick={() => undo.undo()}
              className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent"
              aria-label="Undo"
            >
              <Undo2 className="size-4" />
            </button>
          </Tooltip>
          <Tooltip content="Redo (Ctrl+Shift+Z)" side="bottom">
            <button
              onClick={() => undo.redo()}
              className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent"
              aria-label="Redo"
            >
              <Redo2 className="size-4" />
            </button>
          </Tooltip>
          <Tooltip content="Delete selected (Del)" side="bottom">
            <button
              disabled={!selected}
              onClick={() => {
                if (selected) removeShape(selected);
                setSelected(null);
              }}
              className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent disabled:opacity-40"
              aria-label="Delete selected"
            >
              <Trash2 className="size-4" />
            </button>
          </Tooltip>
        </div>
      )}
      <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-lg border bg-background/95 p-1 text-xs shadow">
        <button
          className="flex size-7 items-center justify-center rounded hover:bg-accent"
          onClick={() => setView((v) => ({ ...v, zoom: Math.max(0.2, v.zoom / 1.2) }))}
          aria-label="Zoom out"
        >
          <ZoomOut className="size-4" />
        </button>
        <button
          className="w-12 text-center tabular-nums hover:underline"
          onClick={() => setView({ x: 0, y: 0, zoom: 1 })}
          title="Reset view"
        >
          {Math.round(view.zoom * 100)}%
        </button>
        <button
          className="flex size-7 items-center justify-center rounded hover:bg-accent"
          onClick={() => setView((v) => ({ ...v, zoom: Math.min(4, v.zoom * 1.2) }))}
          aria-label="Zoom in"
        >
          <ZoomIn className="size-4" />
        </button>
      </div>
      {shapes.length === 0 && !readOnly && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
          Pick a tool and start drawing — everyone here sees it live.
        </div>
      )}
    </div>
  );
}
