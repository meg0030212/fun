/* Data model of the 圖片標註 (annotation) block.
   Coordinates are in "document units": every base image is laid out 1000 units wide, so stroke
   widths and font sizes look the same whatever the resolution of the uploaded picture. */

export type ColorName = 'black' | 'grey' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'violet' | 'white';
export type SizeName = 's' | 'm' | 'l' | 'xl';
export type FillName = 'none' | 'semi' | 'solid';
export type ToolName = 'select' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'note' | 'highlight' | 'eraser';

export interface BaseImage {
  src: string;
  /** position and size on the canvas, in document units */
  x: number; y: number; w: number; h: number;
  /** pixel size of the stored picture (used to export at full resolution) */
  nw: number; nh: number;
}

interface Common { id: string; color: ColorName; size: SizeName }
export interface BoxShape extends Common { type: 'rect' | 'ellipse'; x: number; y: number; w: number; h: number; fill: FillName }
export interface ArrowShape extends Common { type: 'arrow'; x1: number; y1: number; x2: number; y2: number }
/** text grows sideways while typing; once its width is dragged it wraps (wrap = true) */
export interface TextShape extends Common { type: 'text'; x: number; y: number; w: number; h: number; text: string; wrap?: boolean }
export interface NoteShape extends Common { type: 'note'; x: number; y: number; w: number; h: number; text: string }
export interface HighlightShape extends Common { type: 'highlight'; pts: number[] }
export type Shape = BoxShape | ArrowShape | TextShape | NoteShape | HighlightShape;

export interface AnnotDoc {
  v: 1;
  /** size of the base area (all pages stacked), in document units */
  w: number; h: number;
  base: BaseImage[];
  shapes: Shape[];
  kind?: 'image' | 'pdf';
  name?: string;
  /** page count of the source PDF (only the first pages may have been imported) */
  pages?: number;
}

export const BASE_W = 1000;
export const PAGE_GAP = 24;
export const MAX_PDF_PAGES = 10;

export const COLORS: Record<ColorName, { label: string; stroke: string; note: string; hl: string }> = {
  black: { label: '黑色', stroke: '#1d1d1d', note: '#e4e4e2', hl: '#8f8f8f' },
  grey: { label: '灰色', stroke: '#8a939c', note: '#eceff2', hl: '#c3c9cf' },
  red: { label: '紅色', stroke: '#e03131', note: '#ffd1d1', hl: '#ff8f8f' },
  orange: { label: '橘色', stroke: '#f76707', note: '#ffdcb5', hl: '#ffb36b' },
  yellow: { label: '黃色', stroke: '#f2b705', note: '#fff1a6', hl: '#ffe14d' },
  green: { label: '綠色', stroke: '#2f9e44', note: '#ccefd3', hl: '#82e396' },
  blue: { label: '藍色', stroke: '#1c7ed6', note: '#cfe4ff', hl: '#86c3ff' },
  violet: { label: '紫色', stroke: '#9c36b5', note: '#ecd7f6', hl: '#d6a2f2' },
  white: { label: '白色', stroke: '#ffffff', note: '#ffffff', hl: '#ffffff' },
};
export const COLOR_NAMES = Object.keys(COLORS) as ColorName[];

export const SIZE_LABEL: Record<SizeName, string> = { s: '小', m: '中', l: '大', xl: '特大' };
export const SIZES: SizeName[] = ['s', 'm', 'l', 'xl'];
export const FILL_LABEL: Record<FillName, string> = { none: '無填色', semi: '半透明', solid: '實心' };

export const STROKE: Record<SizeName, number> = { s: 2, m: 3.5, l: 6, xl: 10 };
export const FONT: Record<SizeName, number> = { s: 18, m: 24, l: 34, xl: 50 };
export const NOTE_FONT: Record<SizeName, number> = { s: 15, m: 19, l: 26, xl: 36 };
export const HL: Record<SizeName, number> = { s: 12, m: 20, l: 30, xl: 44 };
export const NOTE_SIZE = 200;
export const NOTE_PAD = 14;
export const LINE_H = 1.3;
export const HL_ALPHA = 0.55;
export const SEMI_ALPHA = 0.2;
export const TEXT_COLOR_ON_NOTE = '#1d1d1d';
export const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", Helvetica, Arial, sans-serif';

export const TOOLS: { id: ToolName; label: string; key: string }[] = [
  { id: 'select', label: '選取', key: 'V' },
  { id: 'arrow', label: '箭頭', key: 'A' },
  { id: 'rect', label: '矩形', key: 'R' },
  { id: 'ellipse', label: '橢圓', key: 'O' },
  { id: 'text', label: '文字', key: 'T' },
  { id: 'note', label: '便利貼', key: 'N' },
  { id: 'highlight', label: '螢光筆', key: 'H' },
  { id: 'eraser', label: '橡皮擦', key: 'E' },
];

/* ---------- remembered styles (per browser) ---------- */

export interface Style { color: ColorName; size: SizeName; fill: FillName }
export type StyleGroup = 'draw' | 'note' | 'highlight';
const STYLE_KEY = 'lumen-annot-style';
const DEFAULT_STYLES: Record<StyleGroup, Style> = {
  draw: { color: 'red', size: 'm', fill: 'none' },
  note: { color: 'yellow', size: 'm', fill: 'none' },
  highlight: { color: 'yellow', size: 'm', fill: 'none' },
};

export function styleGroup(t: ToolName | Shape['type']): StyleGroup | null {
  if (t === 'note') return 'note';
  if (t === 'highlight') return 'highlight';
  if (t === 'arrow' || t === 'rect' || t === 'ellipse' || t === 'text') return 'draw';
  return null;
}

export function loadStyles(): Record<StyleGroup, Style> {
  const out = { draw: { ...DEFAULT_STYLES.draw }, note: { ...DEFAULT_STYLES.note }, highlight: { ...DEFAULT_STYLES.highlight } };
  try {
    const raw = JSON.parse(localStorage.getItem(STYLE_KEY) || '{}');
    (Object.keys(out) as StyleGroup[]).forEach((g) => {
      const s = raw?.[g];
      if (!s) return;
      if (COLORS[s.color as ColorName]) out[g].color = s.color;
      if (SIZES.includes(s.size)) out[g].size = s.size;
      if (s.fill === 'none' || s.fill === 'semi' || s.fill === 'solid') out[g].fill = s.fill;
    });
  } catch { /* ignore */ }
  return out;
}

export function saveStyles(s: Record<StyleGroup, Style>) {
  try { localStorage.setItem(STYLE_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

/* ---------- helpers ---------- */

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** keep the saved JSON small: one decimal is plenty for document units */
export function r1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** lay the given pictures out top to bottom, each BASE_W units wide */
export function layoutBase(pics: { src: string; nw: number; nh: number }[]): { base: BaseImage[]; w: number; h: number } {
  let y = 0;
  const base = pics.map((p, i) => {
    const h = r1((BASE_W * p.nh) / Math.max(1, p.nw));
    const b: BaseImage = { src: p.src, x: 0, y: r1(y), w: BASE_W, h, nw: p.nw, nh: p.nh };
    y += h + (i < pics.length - 1 ? PAGE_GAP : 0);
    return b;
  });
  return { base, w: BASE_W, h: r1(y) };
}

export function makeDoc(pics: { src: string; nw: number; nh: number }[], kind: 'image' | 'pdf', name?: string, pages?: number): AnnotDoc {
  const l = layoutBase(pics);
  return { v: 1, w: l.w, h: l.h, base: l.base, shapes: [], kind, name, pages };
}

export function isAnnotDoc(d: any): d is AnnotDoc {
  return !!d && d.v === 1 && Array.isArray(d.base) && Array.isArray(d.shapes);
}

/** approximate size of the saved data, e.g. "1.2 MB" */
export function docSizeLabel(doc: AnnotDoc): string {
  const n = JSON.stringify(doc).length;
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
