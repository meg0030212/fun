import { ArrowShape, HL, Shape, STROKE } from './model';

export interface Box { x: number; y: number; w: number; h: number }
export type Corner = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export type Handle = Corner | 'start' | 'end';
/** on-screen size of text and notes, measured from the DOM */
export type Measured = Record<string, { w: number; h: number }>;

export const CORNER_DIR: Record<Corner, [number, number]> = {
  nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0],
};

export function normBox(x0: number, y0: number, x1: number, y1: number): Box {
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
}

export function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function boxesTouch(a: Box, b: Box): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

export function boxContains(outer: Box, inner: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

export function arrowHead(size: ArrowShape['size']) {
  const sw = STROKE[size];
  const len = Math.max(16, sw * 4);
  return { len, half: len * 0.45 };
}

/** shaft end point (under the head) and the three head corners */
export function arrowGeom(s: ArrowShape) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d, uy = dy / d;
  const { len, half } = arrowHead(s.size);
  const L = Math.min(len, d * 0.6);
  const H = half * (L / len);
  const bx = s.x2 - ux * L, by = s.y2 - uy * L;
  return {
    shaft: [s.x1, s.y1, s.x2 - ux * L * 0.6, s.y2 - uy * L * 0.6] as const,
    head: [s.x2, s.y2, bx - uy * H, by + ux * H, bx + uy * H, by - ux * H] as const,
  };
}

export function shapeBox(s: Shape, m?: Measured): Box {
  switch (s.type) {
    case 'rect': case 'ellipse': return { x: s.x, y: s.y, w: s.w, h: s.h };
    case 'text': {
      const mm = m?.[s.id];
      return { x: s.x, y: s.y, w: mm?.w ?? s.w, h: mm?.h ?? s.h };
    }
    case 'note': {
      const mm = m?.[s.id];
      return { x: s.x, y: s.y, w: s.w, h: Math.max(s.h, mm?.h ?? 0) };
    }
    case 'arrow': {
      const p = arrowHead(s.size).half;
      const b = normBox(s.x1, s.y1, s.x2, s.y2);
      return { x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p };
    }
    case 'highlight': {
      const r = HL[s.size] / 2;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < s.pts.length; i += 2) {
        x0 = Math.min(x0, s.pts[i]); x1 = Math.max(x1, s.pts[i]);
        y0 = Math.min(y0, s.pts[i + 1]); y1 = Math.max(y1, s.pts[i + 1]);
      }
      return { x: x0 - r, y: y0 - r, w: x1 - x0 + 2 * r, h: y1 - y0 + 2 * r };
    }
  }
}

export function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function nearPolyline(pts: number[], x: number, y: number, r: number): boolean {
  if (pts.length === 2) return Math.hypot(x - pts[0], y - pts[1]) <= r;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    if (distToSeg(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]) <= r) return true;
  }
  return false;
}

const isHollow = (s: Shape) => (s.type === 'rect' || s.type === 'ellipse') && s.fill === 'none';

/** how a point relates to a shape: 'edge' = on its outline or body, 'inside' = within a hollow shape */
export function hitKind(s: Shape, x: number, y: number, tol: number, m?: Measured): 'edge' | 'inside' | null {
  switch (s.type) {
    case 'rect': {
      const sw = STROKE[s.size] / 2 + tol;
      const inOuter = x >= s.x - sw && x <= s.x + s.w + sw && y >= s.y - sw && y <= s.y + s.h + sw;
      if (!inOuter) return null;
      if (s.fill !== 'none') return 'edge';
      const inInner = x > s.x + sw && x < s.x + s.w - sw && y > s.y + sw && y < s.y + s.h - sw;
      return inInner ? 'inside' : 'edge';
    }
    case 'ellipse': {
      const a = s.w / 2, b = s.h / 2;
      if (a <= 0 || b <= 0) return null;
      const cx = s.x + a, cy = s.y + b;
      const d = Math.hypot((x - cx) / a, (y - cy) / b);
      const band = (STROKE[s.size] / 2 + tol) / Math.min(a, b);
      if (d > 1 + band) return null;
      if (s.fill !== 'none') return 'edge';
      return d < 1 - band ? 'inside' : 'edge';
    }
    case 'text': case 'note': {
      const bx = shapeBox(s, m);
      return x >= bx.x - tol && x <= bx.x + bx.w + tol && y >= bx.y - tol && y <= bx.y + bx.h + tol ? 'edge' : null;
    }
    case 'arrow':
      return distToSeg(x, y, s.x1, s.y1, s.x2, s.y2) <= STROKE[s.size] / 2 + tol + 2 ? 'edge' : null;
    case 'highlight':
      return nearPolyline(s.pts, x, y, HL[s.size] / 2 + tol) ? 'edge' : null;
  }
}

/** the shape a click lands on: outlines and bodies first (top-most), then the smallest hollow shape around the point */
export function pickShape(shapes: Shape[], x: number, y: number, tol: number, m?: Measured): Shape | null {
  let inside: Shape | null = null;
  let insideArea = Infinity;
  for (let i = shapes.length - 1; i >= 0; i--) {
    const k = hitKind(shapes[i], x, y, tol, m);
    if (k === 'edge') return shapes[i];
    if (k === 'inside') {
      const b = shapeBox(shapes[i], m);
      if (b.w * b.h < insideArea) { inside = shapes[i]; insideArea = b.w * b.h; }
    }
  }
  return inside;
}

/** shapes the eraser touches at a point: hollow shapes only by their outline */
export function eraserHits(shapes: Shape[], x: number, y: number, tol: number, m?: Measured): string[] {
  return shapes.filter((s) => hitKind(s, x, y, tol, m) === 'edge').map((s) => s.id);
}

function segTouchesBox(ax: number, ay: number, bx: number, by: number, r: Box): boolean {
  const inside = (x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  if (inside(ax, ay) || inside(bx, by)) return true;
  const edges: [number, number, number, number][] = [
    [r.x, r.y, r.x + r.w, r.y], [r.x + r.w, r.y, r.x + r.w, r.y + r.h],
    [r.x, r.y + r.h, r.x + r.w, r.y + r.h], [r.x, r.y, r.x, r.y + r.h],
  ];
  return edges.some(([cx, cy, dx, dy]) => segsCross(ax, ay, bx, by, cx, cy, dx, dy));
}

function segsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  return o(ax, ay, bx, by, cx, cy) !== o(ax, ay, bx, by, dx, dy) && o(cx, cy, dx, dy, ax, ay) !== o(cx, cy, dx, dy, bx, by);
}

/** shapes caught by a selection rectangle: fully inside it, or crossed by it */
export function marqueeHits(shapes: Shape[], mq: Box, m?: Measured): string[] {
  return shapes.filter((s) => {
    const b = shapeBox(s, m);
    if (!boxesTouch(b, mq)) return false;
    if (boxContains(mq, b)) return true;
    if (s.type === 'arrow') return segTouchesBox(s.x1, s.y1, s.x2, s.y2, mq);
    if (s.type === 'highlight') {
      if (s.pts.length === 2) return boxContains(mq, { x: s.pts[0], y: s.pts[1], w: 0, h: 0 });
      for (let i = 0; i + 3 < s.pts.length; i += 2) if (segTouchesBox(s.pts[i], s.pts[i + 1], s.pts[i + 2], s.pts[i + 3], mq)) return true;
      return false;
    }
    if (isHollow(s)) {
      // a rectangle drawn entirely inside an empty frame doesn't pick the frame
      const sw = STROKE[s.size];
      return !boxContains({ x: b.x + sw, y: b.y + sw, w: b.w - 2 * sw, h: b.h - 2 * sw }, mq);
    }
    return true;
  }).map((s) => s.id);
}

export function moveShape<T extends Shape>(s: T, dx: number, dy: number): T {
  switch (s.type) {
    case 'arrow': return { ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy };
    case 'highlight': return { ...s, pts: s.pts.map((v, i) => v + (i % 2 ? dy : dx)) };
    default: return { ...s, x: (s as any).x + dx, y: (s as any).y + dy };
  }
}

/** the box a resize handle drag produces (flips when dragged past the opposite side) */
export function dragCorner(b: Box, h: Corner, dx: number, dy: number, keepRatio: boolean, min = 4): Box {
  const [hx, hy] = CORNER_DIR[h];
  let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
  if (hx < 0) x0 += dx; else if (hx > 0) x1 += dx;
  if (hy < 0) y0 += dy; else if (hy > 0) y1 += dy;
  if (keepRatio && hx && hy && b.w > 0 && b.h > 0) {
    const sx = (x1 - x0) / b.w, sy = (y1 - y0) / b.h;
    const sc = Math.max(Math.abs(sx), Math.abs(sy));
    const w = b.w * sc * Math.sign(sx || 1), hh = b.h * sc * Math.sign(sy || 1);
    if (hx < 0) x0 = x1 - w; else x1 = x0 + w;
    if (hy < 0) y0 = y1 - hh; else y1 = y0 + hh;
  }
  const n = normBox(x0, y0, x1, y1);
  return { x: n.x, y: n.y, w: Math.max(min, n.w), h: Math.max(min, n.h) };
}

/** map a shape from one box onto another */
export function resizeShape<T extends Shape>(s: T, from: Box, to: Box): T {
  const fx = (x: number) => (from.w ? to.x + ((x - from.x) * to.w) / from.w : x + to.x - from.x);
  const fy = (y: number) => (from.h ? to.y + ((y - from.y) * to.h) / from.h : y + to.y - from.y);
  switch (s.type) {
    case 'rect': case 'ellipse': case 'note': {
      const n = normBox(fx(s.x), fy(s.y), fx(s.x + s.w), fy(s.y + s.h));
      return { ...s, ...n };
    }
    case 'text': return { ...s, x: to.x, w: Math.max(20, to.w), wrap: true };
    case 'arrow': return { ...s, x1: fx(s.x1), y1: fy(s.y1), x2: fx(s.x2), y2: fy(s.y2) };
    case 'highlight': return { ...s, pts: s.pts.map((v, i) => (i % 2 ? fy(v) : fx(v))) };
  }
  return s;
}

/** smooth a polyline through midpoints: returns [x0, y0, (cx, cy, x, y)*] for quadratic curves */
export function smoothPath(pts: number[]): number[] {
  if (pts.length <= 4) return pts.slice();
  const out = [pts[0], pts[1]];
  for (let i = 2; i + 2 < pts.length; i += 2) {
    out.push(pts[i], pts[i + 1], (pts[i] + pts[i + 2]) / 2, (pts[i + 1] + pts[i + 3]) / 2);
  }
  const n = pts.length;
  out.push(pts[n - 2], pts[n - 1], pts[n - 2], pts[n - 1]);
  return out;
}

export function svgSmoothPath(pts: number[]): string {
  if (pts.length === 2) return `M${pts[0]} ${pts[1]}l0.01 0`;
  if (pts.length === 4) return `M${pts[0]} ${pts[1]}L${pts[2]} ${pts[3]}`;
  const p = smoothPath(pts);
  let d = `M${p[0]} ${p[1]}`;
  for (let i = 2; i + 3 < p.length; i += 4) d += `Q${p[i]} ${p[i + 1]} ${p[i + 2]} ${p[i + 3]}`;
  return d;
}

/** simplify a freehand stroke a little (drop points closer than `min` to the previous one) */
export function thinPoints(pts: number[], min: number): number[] {
  if (pts.length <= 4) return pts;
  const out = [pts[0], pts[1]];
  for (let i = 2; i < pts.length - 2; i += 2) {
    if (Math.hypot(pts[i] - out[out.length - 2], pts[i + 1] - out[out.length - 1]) >= min) out.push(pts[i], pts[i + 1]);
  }
  out.push(pts[pts.length - 2], pts[pts.length - 1]);
  return out;
}
