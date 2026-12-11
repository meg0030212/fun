/* The annotation canvas: a locked base picture (or PDF pages) with arrows, boxes, text, sticky
   notes and highlighter strokes drawn on top. Mouse and keyboard only. */
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isImeKey } from '../ime';
import {
  AnnotDoc, ArrowShape, BoxShape, COLOR_NAMES, COLORS, FILL_LABEL, FillName, FONT, FONT_STACK, HighlightShape, HL, HL_ALPHA, LINE_H,
  loadStyles, newId, NOTE_FONT, NOTE_SIZE, NoteShape, r1, rgba, saveStyles, SEMI_ALPHA, Shape, SIZE_LABEL, SIZES, STROKE,
  Style, styleGroup, TextShape, ToolName, TOOLS,
} from './model';
import {
  arrowGeom, Box, Corner, CORNER_DIR, dragCorner, eraserHits, Handle, marqueeHits, Measured, moveShape, normBox, pickShape,
  resizeShape, shapeBox, svgSmoothPath, thinPoints, unionBox,
} from './geometry';
import { exportPng } from './render';
import { AIcon } from './icons';

export interface AnnotatorApi {
  exportPng(): Promise<Blob>;
  fit(): void;
}

interface Props {
  doc: AnnotDoc;
  readOnly: boolean;
  full: boolean;
  /** finished: a plain picture that fills the frame's width, no tools, no panning or zooming */
  still?: boolean;
  /** double-click on a still picture */
  onEdit?: () => void;
  onChange: (doc: AnnotDoc) => void;
  onExitFull: () => void;
  apiRef: React.MutableRefObject<AnnotatorApi | null>;
}

type Cam = { x: number; y: number; z: number };

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; cam: Cam }
  | { kind: 'move'; start: AnnotDoc; px: number; py: number; ids: string[]; moved: boolean; clickId: string | null }
  | { kind: 'resize'; start: AnnotDoc; px: number; py: number; handle: Handle; box: Box; shape: Shape }
  | { kind: 'marquee'; px: number; py: number; base: string[] }
  | { kind: 'create'; start: AnnotDoc; px: number; py: number; id: string }
  | { kind: 'draw'; start: AnnotDoc; id: string; pts: number[] }
  | { kind: 'erase'; lx: number; ly: number; hits: Set<string> };

const MIN_Z = 0.05;
const MAX_Z = 8;
const ERASER_R = 8; // screen pixels
const HANDLE_R = 7;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** shapes copied with Ctrl+C, shared by every annotation block on the page */
let clipboard: Shape[] = [];
let pasteCount = 0;

const KEY_TOOL: Record<string, ToolName> = { v: 'select', a: 'arrow', r: 'rect', o: 'ellipse', t: 'text', n: 'note', h: 'highlight', e: 'eraser' };
const HANDLE_CURSOR: Record<Corner, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

function roundShape<T extends Shape>(s: T): T {
  switch (s.type) {
    case 'arrow': return { ...s, x1: r1(s.x1), y1: r1(s.y1), x2: r1(s.x2), y2: r1(s.y2) };
    case 'highlight': return { ...s, pts: s.pts.map(r1) };
    default: {
      const b = s as BoxShape;
      return { ...s, x: r1(b.x), y: r1(b.y), w: r1(b.w), h: r1(b.h) };
    }
  }
}

function snapAngle(ox: number, oy: number, x: number, y: number): [number, number] {
  const a = Math.atan2(y - oy, x - ox);
  const step = Math.PI / 12;
  const sa = Math.round(a / step) * step;
  const d = Math.hypot(x - ox, y - oy);
  return [ox + Math.cos(sa) * d, oy + Math.sin(sa) * d];
}

const withShapes = (d: AnnotDoc, shapes: Shape[]): AnnotDoc => ({ ...d, shapes });

/* ---------- shapes ---------- */

const ShapeView = memo(function ShapeView({ s, dim }: { s: Shape; dim: boolean }) {
  const c = COLORS[s.color];
  const style: React.CSSProperties | undefined = dim ? { opacity: 0.25 } : undefined;
  switch (s.type) {
    case 'rect': case 'ellipse': {
      const sw = STROKE[s.size];
      const fill = s.fill === 'none' ? 'none' : s.fill === 'solid' ? c.stroke : rgba(c.stroke, SEMI_ALPHA);
      return (
        <svg className="an-shape" style={style} data-type={s.type}>
          {s.type === 'rect'
            ? <rect x={s.x} y={s.y} width={s.w} height={s.h} fill={fill} stroke={c.stroke} strokeWidth={sw} strokeLinejoin="round" />
            : <ellipse cx={s.x + s.w / 2} cy={s.y + s.h / 2} rx={s.w / 2} ry={s.h / 2} fill={fill} stroke={c.stroke} strokeWidth={sw} />}
        </svg>
      );
    }
    case 'arrow': {
      const g = arrowGeom(s);
      const sw = STROKE[s.size];
      return (
        <svg className="an-shape" style={style} data-type="arrow">
          <line x1={g.shaft[0]} y1={g.shaft[1]} x2={g.shaft[2]} y2={g.shaft[3]} stroke={c.stroke} strokeWidth={sw} strokeLinecap="round" />
          <polygon points={`${g.head[0]},${g.head[1]} ${g.head[2]},${g.head[3]} ${g.head[4]},${g.head[5]}`} fill={c.stroke}
            stroke={c.stroke} strokeWidth={Math.max(1, sw * 0.5)} strokeLinejoin="round" />
        </svg>
      );
    }
    case 'highlight':
      return (
        <svg className="an-shape an-hl" style={style} data-type="highlight">
          <path d={svgSmoothPath(s.pts)} fill="none" stroke={c.hl} strokeWidth={HL[s.size]} strokeLinecap="round" strokeLinejoin="round" opacity={HL_ALPHA} />
        </svg>
      );
    case 'text':
      return (
        <div className={'an-text' + (s.wrap ? ' wrap' : '')} data-sid={s.id} data-type="text"
          style={{ left: s.x, top: s.y, width: s.wrap ? s.w : undefined, fontSize: FONT[s.size], color: c.stroke, ...style }}>
          {s.text}
        </div>
      );
    case 'note':
      return (
        <div className="an-note" data-sid={s.id} data-type="note"
          style={{ left: s.x, top: s.y, width: s.w, minHeight: s.h, fontSize: NOTE_FONT[s.size], background: c.note, ...style }}>
          {s.text}
        </div>
      );
  }
});

/* ---------- the canvas ---------- */

export function Annotator({ doc: docProp, readOnly, full, still = false, onEdit, onChange, onExitFull, apiRef }: Props) {
  const stillRef = useRef(still);
  stillRef.current = still;
  const [doc, setDocState] = useState(docProp);
  const docRef = useRef(doc);
  const setDoc = (d: AnnotDoc) => { docRef.current = d; setDocState(d); };
  const emitted = useRef(docProp);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const past = useRef<AnnotDoc[]>([]);
  const future = useRef<AnnotDoc[]>([]);
  const [, setHistTick] = useState(0);

  const [tool, setToolState] = useState<ToolName>('select');
  const toolRef = useRef(tool);
  const [sel, setSelState] = useState<string[]>([]);
  const selRef = useRef(sel);
  const [editing, setEditingState] = useState<string | null>(null);
  const editingRef = useRef<string | null>(null);
  const editStart = useRef<AnnotDoc | null>(null);
  const [cam, setCamState] = useState<Cam>({ x: 0, y: 0, z: 0.5 });
  const camRef = useRef(cam);
  const camMoved = useRef(false);
  const [styles, setStyles] = useState(loadStyles);
  const stylesRef = useRef(styles);
  stylesRef.current = styles;
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [erasing, setErasing] = useState<Set<string>>(() => new Set());
  const [panning, setPanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const spaceRef = useRef(false);
  const [active, setActiveState] = useState(false);
  const activeRef = useRef(false);
  const fullRef = useRef(full);
  fullRef.current = full;
  const [hoverCursor, setHoverCursor] = useState('');
  const measured = useRef<Measured>({});
  const [, setMeasureTick] = useState(0);
  const gesture = useRef<Gesture | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const editRef = useRef<HTMLDivElement>(null);

  const setTool = (t: ToolName) => {
    toolRef.current = t;
    setToolState(t);
    if (t !== 'select') setSel([]);
  };
  const setSel = (ids: string[]) => { selRef.current = ids; setSelState(ids); };
  const setEditing = (id: string | null) => { editingRef.current = id; setEditingState(id); };
  const setCam = (c: Cam) => { camRef.current = c; setCamState(c); };
  const setActive = (v: boolean) => { activeRef.current = v; setActiveState(v); };

  /* ---------- history ---------- */

  const emit = (d: AnnotDoc) => { emitted.current = d; onChangeRef.current(d); };
  /** make `next` the saved state; `before` is what undo goes back to */
  const commit = (next: AnnotDoc, before: AnnotDoc = docRef.current) => {
    if (next !== before) {
      past.current.push(before);
      if (past.current.length > 100) past.current.shift();
      future.current = [];
    }
    setDoc(next);
    if (next !== emitted.current) emit(next);
    setHistTick((n) => n + 1);
  };
  const prune = (d: AnnotDoc) => setSel(selRef.current.filter((id) => d.shapes.some((s) => s.id === id)));
  const undo = () => {
    const p = past.current.pop();
    if (!p) return;
    future.current.push(docRef.current);
    setDoc(p);
    emit(p);
    prune(p);
    setHistTick((n) => n + 1);
  };
  const redo = () => {
    const f = future.current.pop();
    if (!f) return;
    past.current.push(docRef.current);
    setDoc(f);
    emit(f);
    prune(f);
    setHistTick((n) => n + 1);
  };

  // changed from outside (Lumen undo, the other computer via sync): show the new version
  useEffect(() => {
    if (docProp === emitted.current) return;
    const baseChanged = docProp.base !== docRef.current.base;
    emitted.current = docProp;
    setDoc(docProp);
    past.current = [];
    future.current = [];
    prune(docProp);
    if (editingRef.current && !docProp.shapes.some((s) => s.id === editingRef.current)) setEditing(null);
    if (baseChanged) { camMoved.current = false; fit(); }
  }, [docProp]); // eslint-disable-line

  /* ---------- camera ---------- */

  const toDoc = (cx: number, cy: number) => {
    const r = stageRef.current!.getBoundingClientRect();
    const c = camRef.current;
    return { x: (cx - r.left - c.x) / c.z, y: (cy - r.top - c.y) / c.z };
  };
  const fit = useCallback(() => {
    const el = stageRef.current;
    if (!el || !el.clientWidth || !el.clientHeight) return;
    const W = el.clientWidth, H = el.clientHeight;
    const d = docRef.current;
    if (stillRef.current) {
      // the frame already has the picture's proportions
      const z = clamp(W / (d.w || 1000), MIN_Z, MAX_Z);
      setCam({ x: (W - (d.w || 1000) * z) / 2, y: 0, z });
      return;
    }
    const pad = 24;
    const dw = d.w || 1000, dh = Math.max(1, d.h);
    let z = (W - pad * 2) / dw;
    if (d.base.length <= 1) z = Math.min(z, (H - pad * 2) / dh);
    z = clamp(z, MIN_Z, MAX_Z);
    setCam({ x: (W - dw * z) / 2, y: d.base.length <= 1 ? Math.max(pad, (H - dh * z) / 2) : pad, z });
  }, []);
  const zoomAt = (sx: number, sy: number, factor: number) => {
    const c = camRef.current;
    const z = clamp(c.z * factor, MIN_Z, MAX_Z);
    const k = z / c.z;
    setCam({ x: sx - (sx - c.x) * k, y: sy - (sy - c.y) * k, z });
    camMoved.current = true;
  };
  const zoomCenter = (factor: number) => {
    const el = stageRef.current;
    if (el) zoomAt(el.clientWidth / 2, el.clientHeight / 2, factor);
  };
  const fitNow = () => { camMoved.current = false; fit(); };

  useLayoutEffect(() => {
    fitNow();
    if (full) rootRef.current?.focus({ preventScroll: true });
  }, [full, still]); // eslint-disable-line

  // leaving edit mode: drop the selection and any text being typed
  useEffect(() => {
    if (!still) return;
    if (editingRef.current) finishEditing();
    setSel([]);
    setMarquee(null);
    gesture.current = null;
    if (rootRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }, [still]); // eslint-disable-line

  useEffect(() => {
    const el = stageRef.current!;
    const ro = new ResizeObserver(() => { if (!camMoved.current) fit(); });
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      // until the canvas is clicked, the wheel scrolls the page as usual
      if (stillRef.current || (!activeRef.current && !fullRef.current)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
      if (e.ctrlKey || e.metaKey) {
        zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * k * 0.002));
      } else {
        let dx = e.deltaX * k, dy = e.deltaY * k;
        if (e.shiftKey && !dx) { dx = dy; dy = 0; }
        const c = camRef.current;
        setCam({ ...c, x: c.x - dx, y: c.y - dy });
        camMoved.current = true;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener('wheel', onWheel); };
  }, [fit]); // eslint-disable-line

  /* ---------- measuring text and notes ---------- */

  useLayoutEffect(() => {
    const w = worldRef.current;
    if (!w) return;
    const next: Measured = {};
    let changed = false;
    w.querySelectorAll<HTMLElement>('[data-sid]').forEach((el) => {
      const id = el.dataset.sid!;
      const m = { w: el.offsetWidth, h: el.offsetHeight };
      next[id] = m;
      const o = measured.current[id];
      if (!o || Math.abs(o.w - m.w) > 0.5 || Math.abs(o.h - m.h) > 0.5) changed = true;
    });
    if (Object.keys(next).length !== Object.keys(measured.current).length) changed = true;
    measured.current = next;
    if (changed) setMeasureTick((n) => n + 1);
  });

  /* ---------- text editing ---------- */

  const startEditing = (id: string) => {
    if (readOnly) return;
    editStart.current = docRef.current;
    setSel([id]);
    setEditing(id);
  };
  const createText = (x: number, y: number) => {
    const st = stylesRef.current.draw;
    const fs = FONT[st.size];
    const s: TextShape = { id: newId(), type: 'text', color: st.color, size: st.size, x: r1(x), y: r1(y - (fs * LINE_H) / 2), w: 0, h: r1(fs * LINE_H), text: '' };
    const d = docRef.current;
    editStart.current = d;
    setDoc(withShapes(d, [...d.shapes, s]));
    setSel([s.id]);
    setEditing(s.id);
  };
  const createNote = (x: number, y: number) => {
    const st = stylesRef.current.note;
    const s: NoteShape = { id: newId(), type: 'note', color: st.color, size: st.size, x: r1(x - NOTE_SIZE / 2), y: r1(y - NOTE_SIZE / 2), w: NOTE_SIZE, h: NOTE_SIZE, text: '' };
    const d = docRef.current;
    editStart.current = d;
    setDoc(withShapes(d, [...d.shapes, s]));
    setSel([s.id]);
    setEditing(s.id);
  };
  const finishEditing = () => {
    const id = editingRef.current;
    if (!id) return;
    const el = editRef.current;
    const before = editStart.current || docRef.current;
    editStart.current = null;
    setEditing(null);
    if (toolRef.current === 'text' || toolRef.current === 'note') { toolRef.current = 'select'; setToolState('select'); }
    const d = docRef.current;
    const s = d.shapes.find((x) => x.id === id) as TextShape | NoteShape | undefined;
    if (!s) return;
    const text = (el ? el.innerText : s.text).replace(/ /g, ' ').replace(/\s+$/, '');
    const old = before.shapes.find((x) => x.id === id) as TextShape | NoteShape | undefined;
    if (!text.trim() && s.type === 'text') {
      setSel([]);
      commit(withShapes(d, d.shapes.filter((x) => x.id !== id)), before);
      return;
    }
    const patch: Partial<TextShape> = { text };
    if (el && s.type === 'text') { patch.w = r1(el.offsetWidth); patch.h = r1(el.offsetHeight); }
    if (old && old.text === text && d === before) return;
    commit(withShapes(d, d.shapes.map((x) => (x.id === id ? ({ ...x, ...patch } as Shape) : x))), before);
  };
  const finishRef = useRef(finishEditing);
  finishRef.current = finishEditing;
  useEffect(() => () => { if (editingRef.current) finishRef.current(); }, []);

  useLayoutEffect(() => {
    const el = editRef.current;
    if (!editing || !el) return;
    const s = docRef.current.shapes.find((x) => x.id === editing) as TextShape | NoteShape | undefined;
    el.innerText = s?.text || '';
    el.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const ws = window.getSelection();
    ws?.removeAllRanges();
    ws?.addRange(r);
  }, [editing]);

  /* ---------- selection helpers ---------- */

  const selectedShapes = () => docRef.current.shapes.filter((s) => selRef.current.includes(s.id));
  const selectionBox = (): Box | null => unionBox(selectedShapes().map((s) => shapeBox(s, measured.current)));
  const toScreen = (x: number, y: number) => ({ x: x * camRef.current.z + camRef.current.x, y: y * camRef.current.z + camRef.current.y });

  const handles = (): { handle: Handle; x: number; y: number }[] => {
    if (readOnly || editingRef.current || selRef.current.length !== 1) return [];
    const s = docRef.current.shapes.find((x) => x.id === selRef.current[0]);
    if (!s) return [];
    if (s.type === 'arrow') return [{ handle: 'start', ...toScreen(s.x1, s.y1) }, { handle: 'end', ...toScreen(s.x2, s.y2) }];
    const b = shapeBox(s, measured.current);
    const z = camRef.current.z;
    const small = b.w * z < 36 || b.h * z < 36;
    const corners: Corner[] = s.type === 'text' ? ['w', 'e'] : small ? ['nw', 'ne', 'se', 'sw'] : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    return corners.map((c) => {
      const [hx, hy] = CORNER_DIR[c];
      return { handle: c, ...toScreen(b.x + ((hx + 1) / 2) * b.w, b.y + ((hy + 1) / 2) * b.h) };
    });
  };
  const handleAt = (cx: number, cy: number) => {
    const r = stageRef.current!.getBoundingClientRect();
    return handles().find((h) => Math.abs(h.x - (cx - r.left)) <= HANDLE_R && Math.abs(h.y - (cy - r.top)) <= HANDLE_R) || null;
  };

  /* ---------- pointer ---------- */

  const onPointerDown = (e: React.PointerEvent) => {
    if (still) return;
    const target = e.target as HTMLElement;
    if (editingRef.current && target.closest('.an-editing')) return; // placing the caret in the text being typed
    if (editingRef.current) finishEditing();
    // a text selection left in the page would make Shift+click extend it into the canvas
    window.getSelection()?.removeAllRanges();
    if (!rootRef.current!.contains(document.activeElement) || document.activeElement === editRef.current) rootRef.current!.focus({ preventScroll: true });
    const stage = stageRef.current!;
    const p = toDoc(e.clientX, e.clientY);
    const z = camRef.current.z;
    const tol = 6 / z;
    if (e.button === 1 || (e.button === 0 && (spaceRef.current || readOnly))) {
      e.preventDefault();
      stage.setPointerCapture(e.pointerId);
      gesture.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: camRef.current };
      setPanning(true);
      return;
    }
    if (e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    const d = docRef.current;
    const t = toolRef.current;
    if (t === 'select') {
      const h = handleAt(e.clientX, e.clientY);
      const one = selRef.current.length === 1 ? d.shapes.find((s) => s.id === selRef.current[0]) : undefined;
      if (h && one) {
        gesture.current = { kind: 'resize', start: d, px: p.x, py: p.y, handle: h.handle, box: shapeBox(one, measured.current), shape: one };
        return;
      }
      const hit = pickShape(d.shapes, p.x, p.y, tol, measured.current);
      if (hit) {
        let ids = selRef.current;
        let clickId: string | null = null;
        if (e.shiftKey) ids = ids.includes(hit.id) ? ids.filter((i) => i !== hit.id) : [...ids, hit.id];
        else if (!ids.includes(hit.id)) ids = [hit.id];
        else clickId = hit.id;
        setSel(ids);
        if (ids.includes(hit.id)) gesture.current = { kind: 'move', start: d, px: p.x, py: p.y, ids, moved: false, clickId };
        return;
      }
      const sb = selRef.current.length > 1 ? selectionBox() : null;
      if (sb && !e.shiftKey && p.x >= sb.x && p.x <= sb.x + sb.w && p.y >= sb.y && p.y <= sb.y + sb.h) {
        gesture.current = { kind: 'move', start: d, px: p.x, py: p.y, ids: selRef.current, moved: false, clickId: null };
        return;
      }
      const base = e.shiftKey ? selRef.current : [];
      if (!e.shiftKey) setSel([]);
      gesture.current = { kind: 'marquee', px: p.x, py: p.y, base };
      return;
    }
    if (t === 'eraser') {
      const hits = new Set(eraserHits(d.shapes, p.x, p.y, ERASER_R / z, measured.current));
      gesture.current = { kind: 'erase', lx: p.x, ly: p.y, hits };
      setErasing(new Set(hits));
      return;
    }
    if (t === 'highlight') {
      const st = stylesRef.current.highlight;
      const s: HighlightShape = { id: newId(), type: 'highlight', color: st.color, size: st.size, pts: [r1(p.x), r1(p.y)] };
      setDoc(withShapes(d, [...d.shapes, s]));
      gesture.current = { kind: 'draw', start: d, id: s.id, pts: s.pts };
      return;
    }
    if (t === 'text') {
      const hit = pickShape(d.shapes, p.x, p.y, tol, measured.current);
      if (hit && hit.type === 'text') startEditing(hit.id);
      else createText(p.x, p.y);
      return;
    }
    if (t === 'note') { createNote(p.x, p.y); return; }
    const st = stylesRef.current.draw;
    const id = newId();
    const s: Shape = t === 'arrow'
      ? { id, type: 'arrow', color: st.color, size: st.size, x1: p.x, y1: p.y, x2: p.x, y2: p.y }
      : { id, type: t as 'rect' | 'ellipse', color: st.color, size: st.size, fill: st.fill, x: p.x, y: p.y, w: 0, h: 0 };
    setDoc(withShapes(d, [...d.shapes, s]));
    gesture.current = { kind: 'create', start: d, px: p.x, py: p.y, id };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g) {
      if (readOnly || still || toolRef.current !== 'select' || spaceRef.current) { if (hoverCursor) setHoverCursor(''); return; }
      const h = handleAt(e.clientX, e.clientY);
      let cur = '';
      if (h) cur = h.handle === 'start' || h.handle === 'end' ? 'crosshair' : HANDLE_CURSOR[h.handle as Corner];
      else {
        const p = toDoc(e.clientX, e.clientY);
        if (pickShape(docRef.current.shapes, p.x, p.y, 6 / camRef.current.z, measured.current)) cur = 'move';
      }
      if (cur !== hoverCursor) setHoverCursor(cur);
      return;
    }
    const p = toDoc(e.clientX, e.clientY);
    const z = camRef.current.z;
    switch (g.kind) {
      case 'pan':
        setCam({ ...g.cam, x: g.cam.x + e.clientX - g.sx, y: g.cam.y + e.clientY - g.sy });
        camMoved.current = true;
        break;
      case 'move': {
        let dx = p.x - g.px, dy = p.y - g.py;
        if (!g.moved && Math.hypot(dx, dy) * z < 3) return;
        g.moved = true;
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        setDoc(withShapes(g.start, g.start.shapes.map((s) => (g.ids.includes(s.id) ? moveShape(s, dx, dy) : s))));
        break;
      }
      case 'resize': {
        let next: Shape;
        if (g.handle === 'start' || g.handle === 'end') {
          const a = g.shape as ArrowShape;
          let x = p.x, y = p.y;
          if (e.shiftKey) [x, y] = g.handle === 'start' ? snapAngle(a.x2, a.y2, x, y) : snapAngle(a.x1, a.y1, x, y);
          next = g.handle === 'start' ? { ...a, x1: x, y1: y } : { ...a, x2: x, y2: y };
        } else {
          const nb = dragCorner(g.box, g.handle, p.x - g.px, p.y - g.py, e.shiftKey, 4 / z);
          next = resizeShape(g.shape, g.box, nb);
        }
        setDoc(withShapes(g.start, g.start.shapes.map((s) => (s.id === next.id ? next : s))));
        break;
      }
      case 'marquee': {
        const mq = normBox(g.px, g.py, p.x, p.y);
        setMarquee(mq);
        const hits = marqueeHits(docRef.current.shapes, mq, measured.current);
        setSel(Array.from(new Set([...g.base, ...hits])));
        break;
      }
      case 'create': {
        const d = docRef.current;
        setDoc(withShapes(d, d.shapes.map((s) => {
          if (s.id !== g.id) return s;
          if (s.type === 'arrow') {
            const [x, y] = e.shiftKey ? snapAngle(g.px, g.py, p.x, p.y) : [p.x, p.y];
            return { ...s, x2: x, y2: y };
          }
          let x1 = p.x, y1 = p.y;
          if (e.shiftKey) {
            const m = Math.max(Math.abs(x1 - g.px), Math.abs(y1 - g.py));
            x1 = g.px + Math.sign(x1 - g.px || 1) * m;
            y1 = g.py + Math.sign(y1 - g.py || 1) * m;
          }
          return { ...s, ...normBox(g.px, g.py, x1, y1) } as Shape;
        })));
        break;
      }
      case 'draw': {
        const n = g.pts.length;
        if (Math.hypot(p.x - g.pts[n - 2], p.y - g.pts[n - 1]) * z < 2) return;
        g.pts = [...g.pts, r1(p.x), r1(p.y)];
        const d = docRef.current;
        setDoc(withShapes(d, d.shapes.map((s) => (s.id === g.id ? ({ ...s, pts: g.pts } as Shape) : s))));
        break;
      }
      case 'erase': {
        // check points along the way so a fast stroke doesn't skip shapes
        const r = ERASER_R / z;
        const steps = Math.max(1, Math.ceil(Math.hypot(p.x - g.lx, p.y - g.ly) / r));
        for (let i = 1; i <= steps; i++) {
          const x = g.lx + ((p.x - g.lx) * i) / steps, y = g.ly + ((p.y - g.ly) * i) / steps;
          eraserHits(docRef.current.shapes, x, y, r, measured.current).forEach((id) => g.hits.add(id));
        }
        g.lx = p.x;
        g.ly = p.y;
        setErasing(new Set(g.hits));
        break;
      }
    }
  };

  const onPointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    const z = camRef.current.z;
    switch (g.kind) {
      case 'pan':
        setPanning(false);
        break;
      case 'move':
        if (g.moved) {
          const d = docRef.current;
          commit(withShapes(d, d.shapes.map((s) => (g.ids.includes(s.id) ? roundShape(s) : s))), g.start);
        } else if (g.clickId) setSel([g.clickId]);
        break;
      case 'resize': {
        const d = docRef.current;
        commit(withShapes(d, d.shapes.map((s) => (s.id === g.shape.id ? roundShape(s) : s))), g.start);
        break;
      }
      case 'marquee':
        setMarquee(null);
        break;
      case 'create': {
        const s = docRef.current.shapes.find((x) => x.id === g.id);
        if (!s) break;
        let final: Shape | null = s;
        if (s.type === 'arrow') {
          if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * z < 8) final = null;
        } else if (s.type === 'rect' || s.type === 'ellipse') {
          // a click without dragging: a shape of the usual size centred there
          if (s.w * z < 8 && s.h * z < 8) final = { ...s, x: g.px - 80, y: g.py - 50, w: 160, h: 100 };
        }
        if (!final) { setDoc(g.start); break; }
        commit(withShapes(g.start, [...g.start.shapes, roundShape(final)]), g.start);
        setTool('select');
        setSel([final.id]);
        break;
      }
      case 'draw': {
        const s = docRef.current.shapes.find((x) => x.id === g.id) as HighlightShape | undefined;
        if (!s) break;
        let pts = thinPoints(s.pts, 1.5 / z);
        if (pts.length === 2) pts = [pts[0], pts[1], r1(pts[0] + 0.5), pts[1]];
        commit(withShapes(g.start, [...g.start.shapes, { ...s, pts }]), g.start);
        break;
      }
      case 'erase': {
        setErasing(new Set());
        if (g.hits.size) {
          const d = docRef.current;
          commit(withShapes(d, d.shapes.filter((s) => !g.hits.has(s.id))));
          setSel(selRef.current.filter((id) => !g.hits.has(id)));
        }
        break;
      }
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (still) { onEdit?.(); return; }
    if (readOnly || toolRef.current !== 'select') return;
    const p = toDoc(e.clientX, e.clientY);
    const hit = pickShape(docRef.current.shapes, p.x, p.y, 6 / camRef.current.z, measured.current);
    if (hit && (hit.type === 'text' || hit.type === 'note')) startEditing(hit.id);
    else if (!hit) createText(p.x, p.y);
  };

  /* ---------- commands ---------- */

  const deleteSelected = () => {
    const ids = selRef.current;
    if (!ids.length) return;
    const d = docRef.current;
    commit(withShapes(d, d.shapes.filter((s) => !ids.includes(s.id))));
    setSel([]);
  };
  const duplicate = () => {
    const d = docRef.current;
    const copies = selectedShapes().map((s) => ({ ...moveShape(s, 20, 20), id: newId() }));
    if (!copies.length) return;
    commit(withShapes(d, [...d.shapes, ...copies]));
    setSel(copies.map((c) => c.id));
  };
  const reorder = (front: boolean) => {
    const d = docRef.current;
    const ids = selRef.current;
    const picked = d.shapes.filter((s) => ids.includes(s.id));
    const rest = d.shapes.filter((s) => !ids.includes(s.id));
    if (!picked.length) return;
    commit(withShapes(d, front ? [...rest, ...picked] : [...picked, ...rest]));
  };
  const nudge = (dx: number, dy: number) => {
    const ids = selRef.current;
    if (!ids.length) return;
    const d = docRef.current;
    commit(withShapes(d, d.shapes.map((s) => (ids.includes(s.id) ? roundShape(moveShape(s, dx, dy)) : s))));
  };
  const copySel = () => { clipboard = selectedShapes(); pasteCount = 0; };
  const paste = () => {
    if (!clipboard.length) return false;
    pasteCount++;
    const d = docRef.current;
    const copies = clipboard.map((s) => ({ ...moveShape(s, 20 * pasteCount, 20 * pasteCount), id: newId() }));
    commit(withShapes(d, [...d.shapes, ...copies]));
    toolRef.current = 'select';
    setToolState('select');
    setSel(copies.map((c) => c.id));
    return true;
  };

  /* ---------- styles ---------- */

  const applyStyle = (patch: Partial<Style>) => {
    const ids = selRef.current;
    const next = { ...stylesRef.current };
    if (ids.length) {
      const d = docRef.current;
      const nd = withShapes(d, d.shapes.map((s) => {
        if (!ids.includes(s.id)) return s;
        const g = styleGroup(s.type)!;
        next[g] = { ...next[g], ...patch };
        const n: any = { ...s };
        if (patch.color) n.color = patch.color;
        if (patch.size) n.size = patch.size;
        if (patch.fill && (s.type === 'rect' || s.type === 'ellipse')) n.fill = patch.fill;
        return n as Shape;
      }));
      // while typing, the style change is saved together with the text
      if (editingRef.current) setDoc(nd); else commit(nd);
    } else {
      const g = styleGroup(toolRef.current);
      if (g) next[g] = { ...next[g], ...patch };
    }
    setStyles(next);
    saveStyles(next);
  };

  /* ---------- keyboard ---------- */

  const onKeyDown = (e: KeyboardEvent) => {
    if (editingRef.current) {
      // typing in a text or note: keep Lumen's shortcuts out of it
      e.stopPropagation();
      if ((e.key === 'Escape' && !isImeKey(e)) || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        finishEditing();
        rootRef.current?.focus({ preventScroll: true });
      }
      return;
    }
    const tgt = e.target as HTMLElement;
    if (tgt !== rootRef.current && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    let handled = true;
    if (k === ' ') {
      if (!spaceRef.current) { spaceRef.current = true; setSpaceHeld(true); }
    } else if (mod && k === 'z' && !readOnly) { if (e.shiftKey) redo(); else undo(); }
    else if (mod && k === 'y' && !readOnly) redo();
    else if (mod && k === 'a' && !readOnly) { toolRef.current = 'select'; setToolState('select'); setSel(docRef.current.shapes.map((s) => s.id)); }
    else if (mod && k === 'd' && !readOnly) duplicate();
    else if (mod && k === 'c') { if (selRef.current.length) copySel(); else handled = false; }
    else if (mod && k === 'x' && !readOnly) { if (selRef.current.length) { copySel(); deleteSelected(); } else handled = false; }
    else if (mod && k === 'v' && !readOnly) handled = paste();
    else if (mod && (k === '=' || k === '+')) zoomCenter(1.25);
    else if (mod && k === '-') zoomCenter(0.8);
    else if (mod && k === '0') zoomCenter(1 / camRef.current.z);
    else if (mod || e.altKey) handled = false;
    else if ((k === 'Delete' || k === 'Backspace') && !readOnly) deleteSelected();
    else if (k === 'Escape') {
      if (toolRef.current !== 'select') setTool('select');
      else if (selRef.current.length) setSel([]);
      else if (fullRef.current) onExitFull();
    } else if (k === 'Enter' && !readOnly) {
      const one = selRef.current.length === 1 ? docRef.current.shapes.find((s) => s.id === selRef.current[0]) : null;
      if (one && (one.type === 'text' || one.type === 'note')) startEditing(one.id); else handled = false;
    } else if (k.startsWith('Arrow') && !readOnly && selRef.current.length) {
      const step = e.shiftKey ? 10 : 1;
      nudge(k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0, k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0);
    } else if (k === '+' || k === '=') zoomCenter(1.25);
    else if (k === '-') zoomCenter(0.8);
    else if (k === '!' || (e.shiftKey && e.code === 'Digit1')) fitNow();
    else if (KEY_TOOL[k] && !readOnly && !e.shiftKey) setTool(KEY_TOOL[k]);
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  };
  const keyRef = useRef(onKeyDown);
  keyRef.current = onKeyDown;

  useEffect(() => {
    const root = rootRef.current!;
    const down = (e: KeyboardEvent) => keyRef.current(e);
    const up = (e: KeyboardEvent) => { if (e.key === ' ') { spaceRef.current = false; setSpaceHeld(false); } };
    // copy / cut / paste events while the canvas has focus belong to it, not to the page
    const clip = (e: Event) => { if (!editingRef.current) e.stopPropagation(); };
    root.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    root.addEventListener('copy', clip);
    root.addEventListener('cut', clip);
    root.addEventListener('paste', clip);
    return () => {
      root.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      root.removeEventListener('copy', clip);
      root.removeEventListener('cut', clip);
      root.removeEventListener('paste', clip);
    };
  }, []);

  useEffect(() => {
    apiRef.current = { exportPng: () => exportPng(docRef.current, measured.current), fit: fitNow };
    return () => { apiRef.current = null; };
  }); // eslint-disable-line

  /* ---------- render ---------- */

  const z = cam.z;
  const selShapes = doc.shapes.filter((s) => sel.includes(s.id));
  const group = selShapes.length ? styleGroup(selShapes[0].type) : styleGroup(tool);
  const showPanel = !readOnly && !still && (selShapes.length > 0 || styleGroup(tool) !== null);
  const cur: Style = selShapes.length
    ? { color: selShapes[0].color, size: selShapes[0].size, fill: (selShapes.find((s) => s.type === 'rect' || s.type === 'ellipse') as BoxShape | undefined)?.fill ?? styles.draw.fill }
    : styles[group || 'draw'];
  const showFill = selShapes.length ? selShapes.some((s) => s.type === 'rect' || s.type === 'ellipse') : tool === 'rect' || tool === 'ellipse';
  const hs = handles();
  const boxes = editing ? [] : selShapes.map((s) => ({ s, b: shapeBox(s, measured.current) }));
  const groupBox = selShapes.length > 1 ? unionBox(boxes.map((x) => x.b)) : null;
  const sc = (x: number, y: number) => ({ x: x * z + cam.x, y: y * z + cam.y });
  const keepFocus = (e: React.SyntheticEvent) => e.preventDefault();

  return (
    <div className={'an-root' + (still ? ' still' : active || full ? ' active' : '')} ref={rootRef} tabIndex={still ? -1 : 0}
      onFocus={() => setActive(true)}
      onBlur={(e) => { if (!rootRef.current!.contains(e.relatedTarget as Node)) setActive(false); }}>
      <div
        ref={stageRef}
        className={`an-stage tool-${readOnly ? 'view' : tool}${panning ? ' panning' : spaceHeld ? ' grab' : ''}`}
        style={hoverCursor && !panning && !spaceHeld ? { cursor: hoverCursor } : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        // focus is handled above: the browser's own mousedown focus would take it away from a text just created
        onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('.an-editing')) e.preventDefault(); }}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="an-world" ref={worldRef}
          style={{ width: doc.w, height: doc.h, fontFamily: FONT_STACK, transform: `translate(${cam.x}px, ${cam.y}px) scale(${z})` }}>
          {doc.base.map((b, i) => (
            <img key={i} className="an-base" src={b.src} alt="" draggable={false} style={{ left: b.x, top: b.y, width: b.w, height: b.h }} />
          ))}
          {doc.shapes.map((s) => {
            if (s.id !== editing) return <ShapeView key={s.id} s={s} dim={erasing.has(s.id)} />;
            const isNote = s.type === 'note';
            const ts = s as TextShape | NoteShape;
            return (
              <div key={s.id + '-edit'} ref={editRef} data-sid={s.id}
                className={(isNote ? 'an-note' : 'an-text' + ((s as TextShape).wrap ? ' wrap' : '')) + ' an-editing'}
                contentEditable="plaintext-only" suppressContentEditableWarning spellCheck={false}
                onBlur={() => finishEditing()}
                style={isNote
                  ? { left: ts.x, top: ts.y, width: ts.w, minHeight: ts.h, fontSize: NOTE_FONT[ts.size], background: COLORS[ts.color].note }
                  : { left: ts.x, top: ts.y, width: (s as TextShape).wrap ? ts.w : undefined, fontSize: FONT[ts.size], color: COLORS[ts.color].stroke }} />
            );
          })}
        </div>
        <svg className="an-overlay">
          {boxes.map(({ s, b }) => {
            if (s.type === 'arrow') {
              const a = sc(s.x1, s.y1), c = sc(s.x2, s.y2);
              return <line key={s.id} x1={a.x} y1={a.y} x2={c.x} y2={c.y} className="an-sel-line" />;
            }
            const a = sc(b.x, b.y);
            return <rect key={s.id} x={a.x} y={a.y} width={b.w * z} height={b.h * z} className="an-sel" />;
          })}
          {groupBox && (() => { const a = sc(groupBox.x, groupBox.y); return <rect x={a.x - 4} y={a.y - 4} width={groupBox.w * z + 8} height={groupBox.h * z + 8} className="an-sel group" />; })()}
          {hs.map((h) => (h.handle === 'start' || h.handle === 'end'
            ? <circle key={h.handle} cx={h.x} cy={h.y} r={5} className="an-handle" />
            : <rect key={h.handle} x={h.x - 4} y={h.y - 4} width={8} height={8} rx={1.5} className="an-handle" />))}
          {marquee && (() => { const a = sc(marquee.x, marquee.y); return <rect x={a.x} y={a.y} width={marquee.w * z} height={marquee.h * z} className="an-marquee" />; })()}
        </svg>
      </div>

      {!readOnly && !still && (
        <div className="an-toolbar" onPointerDown={keepFocus} onMouseDown={keepFocus}>
          {TOOLS.map((t) => (
            <button key={t.id} className={'an-tool' + (tool === t.id ? ' on' : '')} title={`${t.label}（${t.key}）`} aria-label={t.label}
              onClick={() => setTool(t.id)}>
              {React.createElement(AIcon[t.id])}
            </button>
          ))}
        </div>
      )}

      {showPanel && (
        <div className="an-panel" onPointerDown={keepFocus} onMouseDown={keepFocus}>
          <div className="an-swatches">
            {COLOR_NAMES.map((c) => (
              <button key={c} className={'an-swatch' + (cur.color === c ? ' on' : '')} title={COLORS[c].label} aria-label={COLORS[c].label}
                onClick={() => applyStyle({ color: c })}>
                <span style={{ background: group === 'note' ? COLORS[c].note : group === 'highlight' ? COLORS[c].hl : COLORS[c].stroke }} />
              </button>
            ))}
          </div>
          <div className="an-seg">
            {SIZES.map((s) => (
              <button key={s} className={cur.size === s ? 'on' : ''} onClick={() => applyStyle({ size: s })}>{SIZE_LABEL[s]}</button>
            ))}
          </div>
          {showFill && (
            <div className="an-seg">
              {(['none', 'semi', 'solid'] as FillName[]).map((f) => (
                <button key={f} className={cur.fill === f ? 'on' : ''} onClick={() => applyStyle({ fill: f })}>{FILL_LABEL[f]}</button>
              ))}
            </div>
          )}
          {selShapes.length > 0 && !editing && (
            <div className="an-actions">
              <button title="移到最上層" aria-label="移到最上層" onClick={() => reorder(true)}><AIcon.front size={16} /></button>
              <button title="移到最下層" aria-label="移到最下層" onClick={() => reorder(false)}><AIcon.back size={16} /></button>
              <button title="複製（Ctrl+D）" aria-label="複製" onClick={duplicate}><AIcon.copy size={16} /></button>
              <button title="刪除（Delete）" aria-label="刪除" onClick={deleteSelected}><AIcon.trash size={16} /></button>
            </div>
          )}
        </div>
      )}

      {!still && <div className="an-zoom" onPointerDown={keepFocus} onMouseDown={keepFocus}>
        {!readOnly && <>
          <button title="復原（Ctrl+Z）" aria-label="復原" disabled={!past.current.length} onClick={undo}><AIcon.undo size={16} /></button>
          <button title="重做（Ctrl+Shift+Z）" aria-label="重做" disabled={!future.current.length} onClick={redo}><AIcon.redo size={16} /></button>
          <span className="an-sep" />
        </>}
        <button title="縮小（-）" aria-label="縮小" onClick={() => zoomCenter(0.8)}><AIcon.minus size={16} /></button>
        <button className="an-pct" title="縮放為 100%" onClick={() => zoomCenter(1 / camRef.current.z)}>{Math.round(z * 100)}%</button>
        <button title="放大（+）" aria-label="放大" onClick={() => zoomCenter(1.25)}><AIcon.plus size={16} /></button>
        <button title="符合畫面（Shift+1）" aria-label="符合畫面" onClick={fitNow}><AIcon.fit size={16} /></button>
      </div>}
    </div>
  );
}
