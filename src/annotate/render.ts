/* Draws an annotation document onto a canvas, for "匯出 PNG". The on-screen canvas uses SVG and
   HTML; this mirrors it with the 2D canvas API so the export never depends on the DOM. */
import { AnnotDoc, COLORS, FONT, FONT_STACK, HL, HL_ALPHA, LINE_H, NOTE_FONT, NOTE_PAD, rgba, SEMI_ALPHA, Shape, STROKE, TEXT_COLOR_ON_NOTE } from './model';
import { arrowGeom, Box, Measured, shapeBox, smoothPath, unionBox } from './geometry';

const EXTERNAL = '無法匯出：底圖來自外部網站，該網站不允許把它存成圖片。可以先把圖片下載到電腦，再用「更換底圖」上傳。';

/** split text into lines no wider than maxW: words stay whole, CJK breaks between characters */
export function wrapText(measure: (s: string) => number, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const tokens = para.match(/[A-Za-z0-9À-ɏ'’.,:;!?%\-]+\s*|\s+|[^]/gu) || [];
    let line = '';
    const pushLong = (tok: string) => {
      // a single word wider than the line: break it anywhere
      let chunk = '';
      for (const ch of Array.from(tok)) {
        if (chunk && measure(chunk + ch) > maxW) { out.push(chunk); chunk = ch; } else chunk += ch;
      }
      return chunk;
    };
    for (const tok of tokens) {
      const cand = line + tok;
      if (measure(cand.trimEnd()) <= maxW) { line = cand; continue; }
      if (line.trim()) out.push(line.trimEnd());
      const t = tok.replace(/^\s+/, '');
      line = measure(t.trimEnd()) > maxW ? pushLong(t) : t;
    }
    out.push(line.trimEnd());
  }
  return out;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) img.crossOrigin = 'anonymous';
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('圖片載入失敗'));
    img.src = src;
  });
}

function textLines(ctx: CanvasRenderingContext2D, s: Shape & { type: 'text' | 'note' }): string[] {
  if (s.type === 'text') return s.wrap ? wrapText((t) => ctx.measureText(t).width, s.text, s.w) : s.text.split('\n');
  return wrapText((t) => ctx.measureText(t).width, s.text, s.w - NOTE_PAD * 2);
}

export function drawShape(ctx: CanvasRenderingContext2D, s: Shape) {
  const c = COLORS[s.color];
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (s.type) {
    case 'rect': case 'ellipse': {
      ctx.beginPath();
      if (s.type === 'rect') ctx.rect(s.x, s.y, s.w, s.h);
      else ctx.ellipse(s.x + s.w / 2, s.y + s.h / 2, s.w / 2, s.h / 2, 0, 0, Math.PI * 2);
      if (s.fill !== 'none') { ctx.fillStyle = s.fill === 'solid' ? c.stroke : rgba(c.stroke, SEMI_ALPHA); ctx.fill(); }
      ctx.strokeStyle = c.stroke;
      ctx.lineWidth = STROKE[s.size];
      ctx.stroke();
      break;
    }
    case 'arrow': {
      const g = arrowGeom(s);
      ctx.strokeStyle = c.stroke;
      ctx.fillStyle = c.stroke;
      ctx.lineWidth = STROKE[s.size];
      ctx.beginPath();
      ctx.moveTo(g.shaft[0], g.shaft[1]);
      ctx.lineTo(g.shaft[2], g.shaft[3]);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(g.head[0], g.head[1]);
      ctx.lineTo(g.head[2], g.head[3]);
      ctx.lineTo(g.head[4], g.head[5]);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = Math.max(1, STROKE[s.size] * 0.5);
      ctx.stroke();
      break;
    }
    case 'highlight': {
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = HL_ALPHA;
      ctx.strokeStyle = c.hl;
      ctx.lineWidth = HL[s.size];
      ctx.beginPath();
      const p = smoothPath(s.pts);
      ctx.moveTo(p[0], p[1]);
      if (p.length === 2) ctx.lineTo(p[0] + 0.01, p[1]);
      else if (p.length === 4) ctx.lineTo(p[2], p[3]);
      else for (let i = 2; i + 3 < p.length; i += 4) ctx.quadraticCurveTo(p[i], p[i + 1], p[i + 2], p[i + 3]);
      ctx.stroke();
      break;
    }
    case 'text': {
      const fs = FONT[s.size];
      ctx.font = `${fs}px ${FONT_STACK}`;
      ctx.fillStyle = c.stroke;
      ctx.textBaseline = 'middle';
      const lh = fs * LINE_H;
      textLines(ctx, s).forEach((l, i) => ctx.fillText(l, s.x, s.y + i * lh + lh / 2));
      break;
    }
    case 'note': {
      const fs = NOTE_FONT[s.size];
      ctx.font = `${fs}px ${FONT_STACK}`;
      const lh = fs * LINE_H;
      const lines = textLines(ctx, s);
      const h = Math.max(s.h, lines.length * lh + NOTE_PAD * 2);
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.18)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = c.note;
      ctx.beginPath();
      ctx.roundRect(s.x, s.y, s.w, h, 6);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = TEXT_COLOR_ON_NOTE;
      ctx.textBaseline = 'middle';
      lines.forEach((l, i) => ctx.fillText(l, s.x + NOTE_PAD, s.y + NOTE_PAD + i * lh + lh / 2));
      break;
    }
  }
  ctx.restore();
}

/** the area an export covers: the base pictures plus anything drawn outside them */
export function exportBounds(doc: AnnotDoc, m?: Measured): Box {
  const boxes: Box[] = doc.base.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
  const shapes = unionBox(doc.shapes.map((s) => shapeBox(s, m)));
  const base = unionBox(boxes) || shapes || { x: 0, y: 0, w: doc.w, h: Math.max(1, doc.h) };
  if (!shapes) return base;
  const all = unionBox([base, shapes])!;
  if (all.x === base.x && all.y === base.y && all.w === base.w && all.h === base.h) return base;
  const pad = 12;
  return { x: all.x - pad, y: all.y - pad, w: all.w + pad * 2, h: all.h + pad * 2 };
}

export async function renderDoc(doc: AnnotDoc, m?: Measured): Promise<HTMLCanvasElement> {
  const b = exportBounds(doc, m);
  // full resolution of the stored pictures, within what browsers can allocate
  let scale = Math.min(3, Math.max(1, ...doc.base.map((p) => p.nw / p.w)));
  if (!doc.base.length) scale = 2;
  const MAX_AREA = 16_000_000, MAX_SIDE = 16_000;
  scale = Math.min(scale, Math.sqrt(MAX_AREA / (b.w * b.h)), MAX_SIDE / b.w, MAX_SIDE / b.h);
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(b.w * scale));
  cv.height = Math.max(1, Math.round(b.h * scale));
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.scale(scale, scale);
  ctx.translate(-b.x, -b.y);
  ctx.imageSmoothingQuality = 'high';
  for (const p of doc.base) {
    const img = await loadImage(p.src).catch(() => { throw new Error(EXTERNAL); });
    ctx.drawImage(img, p.x, p.y, p.w, p.h);
  }
  doc.shapes.forEach((s) => drawShape(ctx, s));
  return cv;
}

export async function exportPng(doc: AnnotDoc, m?: Measured): Promise<Blob> {
  const cv = await renderDoc(doc, m);
  const blob = await new Promise<Blob | null>((res) => {
    try { cv.toBlob(res, 'image/png'); } catch { res(null); }
  });
  if (!blob) throw new Error(EXTERNAL);
  return blob;
}
