// Geometry shared by the webview renderer and the PDF appearance generator, so both draw the same shapes.
import type { Annotation, LineAnn } from './model';

export type Pt = [number, number];
export type Rect = [number, number, number, number];

/** Smoothed ink path as segments: move, then quadratic curves through midpoints, then a final line. */
export interface QuadSeg {
  c: Pt; // control point
  p: Pt; // end point
}

export function smoothPath(flat: number[]): { start: Pt; segs: QuadSeg[]; end: Pt | null } {
  const pts: Pt[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  if (pts.length === 0) return { start: [0, 0], segs: [], end: null };
  const segs: QuadSeg[] = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const mid: Pt = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
    segs.push({ c: pts[i], p: mid });
  }
  return { start: pts[0], segs, end: pts.length > 1 ? pts[pts.length - 1] : null };
}

/** Ramer–Douglas–Peucker simplification of a flat point list. */
export function simplify(flat: number[], tolerance: number): number[] {
  const pts: Pt[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  if (pts.length <= 2) return flat.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  const t2 = tolerance * tolerance;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segDist2(pts[i], pts[a], pts[b]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > t2) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out: number[] = [];
  pts.forEach((p, i) => keep[i] && out.push(p[0], p[1]));
  return out;
}

function segDist2(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = a[0] + t * dx - p[0];
  const y = a[1] + t * dy - p[1];
  return x * x + y * y;
}

export function arrowSize(width: number): number {
  return Math.max(6, width * 4);
}

/** Two points of an open arrow head at `tip`, pointing away from `from`. */
export function arrowHead(tip: Pt, from: Pt, width: number): [Pt, Pt] {
  const len = arrowSize(width);
  const ang = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const spread = Math.PI / 7;
  return [
    [tip[0] - len * Math.cos(ang - spread), tip[1] - len * Math.sin(ang - spread)],
    [tip[0] - len * Math.cos(ang + spread), tip[1] - len * Math.sin(ang + spread)],
  ];
}

export function bboxOf(flat: number[], pad = 0): Rect {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    x1 = Math.min(x1, flat[i]);
    x2 = Math.max(x2, flat[i]);
    y1 = Math.min(y1, flat[i + 1]);
    y2 = Math.max(y2, flat[i + 1]);
  }
  if (!isFinite(x1)) return [0, 0, 0, 0];
  return [x1 - pad, y1 - pad, x2 + pad, y2 + pad];
}

/** Recomputes the rect of annotations whose geometry defines it. */
export function computeRect(a: Annotation): Rect {
  switch (a.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
      return bboxOf(a.quads, 1);
    case 'ink':
      return bboxOf(a.paths.flat(), a.width / 2 + 1);
    case 'line':
      return bboxOf(a.points, Math.max(a.width, a.arrowStart || a.arrowEnd ? arrowSize(a.width) : 0) + 1);
    default:
      return a.rect;
  }
}

export function lineArrows(a: LineAnn): { start: [Pt, Pt] | null; end: [Pt, Pt] | null } {
  const p1: Pt = [a.points[0], a.points[1]];
  const p2: Pt = [a.points[2], a.points[3]];
  return {
    start: a.arrowStart ? arrowHead(p1, p2, a.width) : null,
    end: a.arrowEnd ? arrowHead(p2, p1, a.width) : null,
  };
}

/** Moves an annotation by (dx, dy) in user space; returns a new object. */
export function translate<T extends Annotation>(a: T, dx: number, dy: number): T {
  const r: Rect = [a.rect[0] + dx, a.rect[1] + dy, a.rect[2] + dx, a.rect[3] + dy];
  const moved = { ...a, rect: r } as T;
  const shift = (flat: number[]) => flat.map((v, i) => v + (i % 2 === 0 ? dx : dy));
  switch (moved.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
      (moved as any).quads = shift(moved.quads);
      break;
    case 'ink':
      (moved as any).paths = moved.paths.map(shift);
      break;
    case 'line':
      (moved as any).points = shift(moved.points) as any;
      break;
  }
  return moved;
}

/** Scales an annotation from `from` rect to `to` rect (used by resize handles). */
export function scaleTo<T extends Annotation>(a: T, to: Rect): T {
  const from = a.rect;
  const sx = (to[2] - to[0]) / Math.max(1e-6, from[2] - from[0]);
  const sy = (to[3] - to[1]) / Math.max(1e-6, from[3] - from[1]);
  const map = (flat: number[]) => flat.map((v, i) => (i % 2 === 0 ? to[0] + (v - from[0]) * sx : to[1] + (v - from[1]) * sy));
  const out = { ...a, rect: to } as T;
  if (out.type === 'ink') (out as any).paths = out.paths.map(map);
  if (out.type === 'line') (out as any).points = map(out.points);
  return out;
}

/** Greedy word wrap with a width measure (used for free text boxes on both sides). */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (para === '') {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let cur = '';
    for (const w of words) {
      const next = cur + w;
      if (cur && measure(next.trimEnd()) > maxWidth) {
        lines.push(cur.trimEnd());
        cur = w.trimStart();
        // Break words longer than a line.
        while (cur && measure(cur) > maxWidth) {
          let i = cur.length;
          while (i > 1 && measure(cur.slice(0, i)) > maxWidth) i--;
          lines.push(cur.slice(0, i));
          cur = cur.slice(i);
        }
      } else {
        cur = next;
      }
    }
    lines.push(cur.trimEnd());
  }
  return lines;
}

export const FREETEXT_PAD = 3;
export const LINE_HEIGHT = 1.2;
