import type { Annotation, RGB } from '../src/shared/model';
import { FREETEXT_PAD, LINE_HEIGHT, lineArrows, smoothPath } from '../src/shared/geometry';
import type { PageView, Viewer } from './viewer';

const NS = 'http://www.w3.org/2000/svg';

export function css(c: RGB): string {
  return `rgb(${Math.round(c[0] * 255)} ${Math.round(c[1] * 255)} ${Math.round(c[2] * 255)})`;
}

export function hexToRgb(h: string): RGB {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(h);
  if (!m) return [0, 0, 0];
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
}

export function rgbToHex(c: RGB): string {
  return '#' + c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export function inkPathD(flat: number[]): string {
  const { start, segs, end } = smoothPath(flat);
  let d = `M${start[0]} ${start[1]}`;
  if (!end) return d + ` L${start[0] + 0.01} ${start[1]}`;
  for (const { c, p } of segs) d += ` Q${c[0]} ${c[1]} ${p[0]} ${p[1]}`;
  return d + ` L${end[0]} ${end[1]}`;
}

/** Transform that undoes the y-flip inside a rect, so text and images are upright. */
function unflip(r: number[]): string {
  return `matrix(1 0 0 -1 0 ${r[1] + r[3]})`;
}

const imageUrls = new Map<string, string>();
function imageUrl(a: { id: string; data: string; mime: string }): string {
  const key = `${a.id}:${a.data.length}:${a.data.slice(0, 48)}:${a.data.slice(-48)}`;
  let u = imageUrls.get(key);
  if (!u) {
    const bin = atob(a.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    u = URL.createObjectURL(new Blob([bytes], { type: a.mime }));
    imageUrls.set(key, u);
  }
  return u;
}

export interface RenderOptions {
  selectedId: string | null;
  editingId: string | null;
  zoom: number;
  onEditorReady?: (div: HTMLDivElement, a: Annotation) => void;
}

/** Visible highlight polygons, drawn in the multiply-blended layer under the text. */
export function renderHighlightFill(a: Annotation): SVGGElement | null {
  if (a.type !== 'highlight') return null;
  const g = el('g', { 'data-hl': a.id });
  for (let i = 0; i + 7 < a.quads.length; i += 8) {
    const q = a.quads.slice(i, i + 8);
    g.appendChild(el('polygon', { points: `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`, fill: css(a.color), 'fill-opacity': a.opacity }));
  }
  return g;
}

export function renderAnnotation(a: Annotation, o: RenderOptions): SVGGElement {
  const g = el('g', { class: `ann ann-${a.type}`, 'data-id': a.id });
  const [x1, y1, x2, y2] = a.rect;
  const color = css(a.color);
  const hitPad = 6 / o.zoom;
  const box = () => g.appendChild(el('rect', { class: 'hit', x: x1, y: y1, width: Math.max(0.1, x2 - x1), height: Math.max(0.1, y2 - y1) }));

  switch (a.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly': {
      for (let i = 0; i + 7 < a.quads.length; i += 8) {
        const q = a.quads.slice(i, i + 8);
        const pts = `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`;
        if (a.type === 'highlight') {
          g.appendChild(el('polygon', { points: pts, class: 'hit hit-fill' }));
        } else {
          const h = Math.abs(q[1] - q[5]);
          const w = Math.max(0.5, h / 14);
          const base = Math.min(q[1], q[5]);
          if (a.type === 'squiggly') {
            const amp = Math.max(0.8, h / 12);
            let d = `M${q[0]} ${base + amp}`;
            let up = true;
            for (let x = q[0] + amp * 2; x <= q[2] + 0.01; x += amp * 2, up = !up) d += ` L${x} ${up ? base + 2 * amp : base}`;
            g.appendChild(el('path', { d, stroke: color, 'stroke-width': w, fill: 'none', 'stroke-opacity': a.opacity }));
          } else {
            const y = a.type === 'underline' ? base + w : base + h * 0.42;
            g.appendChild(el('line', { x1: q[0], y1: y, x2: q[2], y2: y, stroke: color, 'stroke-width': w, 'stroke-opacity': a.opacity }));
          }
          g.appendChild(el('polygon', { points: pts, class: 'hit' }));
        }
      }
      break;
    }
    case 'ink': {
      for (const p of a.paths) {
        const d = inkPathD(p);
        g.appendChild(el('path', { d, class: 'hit-stroke', 'stroke-width': Math.max(a.width, hitPad * 2) }));
        g.appendChild(el('path', { d, stroke: color, 'stroke-width': a.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none', 'stroke-opacity': a.opacity }));
      }
      break;
    }
    case 'square':
    case 'circle': {
      const h = a.width / 2;
      const attrs = { stroke: color, 'stroke-width': a.width, fill: a.fill ? css(a.fill) : 'none', opacity: a.opacity };
      if (a.type === 'square') g.appendChild(el('rect', { ...attrs, x: x1 + h, y: y1 + h, width: Math.max(0, x2 - x1 - a.width), height: Math.max(0, y2 - y1 - a.width) }));
      else g.appendChild(el('ellipse', { ...attrs, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, rx: Math.max(0, (x2 - x1) / 2 - h), ry: Math.max(0, (y2 - y1) / 2 - h) }));
      if (a.fill) box();
      else {
        const shape = g.lastElementChild!.cloneNode() as SVGElement;
        shape.setAttribute('class', 'hit-stroke');
        shape.setAttribute('stroke-width', String(Math.max(a.width, hitPad * 2)));
        shape.removeAttribute('opacity');
        g.prepend(shape);
      }
      break;
    }
    case 'line': {
      const [lx1, ly1, lx2, ly2] = a.points;
      g.appendChild(el('line', { x1: lx1, y1: ly1, x2: lx2, y2: ly2, class: 'hit-stroke', 'stroke-width': Math.max(a.width, hitPad * 2) }));
      const s = { stroke: color, 'stroke-width': a.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none', opacity: a.opacity };
      g.appendChild(el('line', { ...s, x1: lx1, y1: ly1, x2: lx2, y2: ly2 }));
      const { start, end } = lineArrows(a);
      for (const [tip, head] of [[[lx1, ly1], start], [[lx2, ly2], end]] as const) {
        if (head) g.appendChild(el('polyline', { ...s, points: `${head[0][0]},${head[0][1]} ${tip[0]},${tip[1]} ${head[1][0]},${head[1][1]}` }));
      }
      break;
    }
    case 'freetext': {
      const inner = el('g', { transform: unflip(a.rect) });
      if (a.fill || a.border) {
        inner.appendChild(el('rect', { x: x1 + 0.5, y: y1 + 0.5, width: Math.max(0, x2 - x1 - 1), height: Math.max(0, y2 - y1 - 1), fill: a.fill ? css(a.fill) : 'none', stroke: a.border ? color : 'none', 'stroke-width': 1, opacity: a.opacity }));
      }
      const fo = el('foreignObject', { x: x1, y: y1, width: Math.max(1, x2 - x1), height: Math.max(1, y2 - y1) });
      const div = document.createElement('div');
      div.className = 'ft-text';
      div.style.cssText = `font-size:${a.fontSize}px;line-height:${LINE_HEIGHT};padding:${FREETEXT_PAD}px;color:${color};opacity:${a.opacity}`;
      div.textContent = a.text;
      if (o.editingId === a.id) {
        div.contentEditable = 'plaintext-only';
        div.classList.add('editing');
        fo.setAttribute('height', String(Math.max(y2 - y1, a.fontSize * 40)));
        o.onEditorReady?.(div, a);
      }
      fo.appendChild(div);
      inner.appendChild(fo);
      g.appendChild(inner);
      if (o.editingId !== a.id) box();
      break;
    }
    case 'note': {
      const inner = el('g', { transform: unflip(a.rect) });
      const w = x2 - x1, h = y2 - y1;
      const t = (fx: number, fy: number) => `${x1 + w * fx},${y1 + h * fy}`;
      // Speech bubble (y grows downward inside the unflipped group).
      inner.appendChild(el('path', {
        d: `M${t(0.18, 0.08)} L${t(0.82, 0.08)} Q${t(0.92, 0.08)} ${t(0.92, 0.2)} L${t(0.92, 0.6)} Q${t(0.92, 0.72)} ${t(0.82, 0.72)} L${t(0.42, 0.72)} L${t(0.2, 0.94)} L${t(0.28, 0.72)} L${t(0.18, 0.72)} Q${t(0.08, 0.72)} ${t(0.08, 0.6)} L${t(0.08, 0.2)} Q${t(0.08, 0.08)} ${t(0.18, 0.08)} Z`,
        fill: color,
        stroke: '#404040',
        'stroke-width': Math.max(0.6, w / 25),
      }));
      for (const fy of [0.27, 0.4, 0.53]) inner.appendChild(el('line', { x1: x1 + w * 0.22, x2: x1 + w * 0.78, y1: y1 + h * fy, y2: y1 + h * fy, stroke: '#404040', 'stroke-width': Math.max(0.5, w / 22) }));
      g.appendChild(inner);
      box();
      break;
    }
    case 'image': {
      const inner = el('g', { transform: unflip(a.rect) });
      inner.appendChild(el('image', { href: imageUrl(a), x: x1, y: y1, width: Math.max(0.1, x2 - x1), height: Math.max(0.1, y2 - y1), preserveAspectRatio: 'none', opacity: a.opacity }));
      g.appendChild(inner);
      box();
      break;
    }
  }
  if (a.contents || a.replies.length) g.classList.add('has-comment');
  return g;
}

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'p1' | 'p2';

export function handlesFor(a: Annotation): Handle[] {
  switch (a.type) {
    case 'line':
      return ['p1', 'p2'];
    case 'square':
    case 'circle':
    case 'freetext':
    case 'image':
    case 'ink':
      return ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    default:
      return [];
  }
}

/** Selection outline + handles in CSS pixel space. */
export function renderSelection(viewer: Viewer, p: PageView, a: Annotation): void {
  const r = viewer.toCss(p, a.rect);
  const pad = 3;
  p.overlay.appendChild(el('rect', { class: 'sel-outline', x: r.left - pad, y: r.top - pad, width: r.width + pad * 2, height: r.height + pad * 2 }));
  const hs = handlesFor(a);
  const size = 8;
  for (const h of hs) {
    let cx: number, cy: number;
    if (h === 'p1' || h === 'p2') {
      const pt = a.type === 'line' ? (h === 'p1' ? [a.points[0], a.points[1]] : [a.points[2], a.points[3]]) : [0, 0];
      [cx, cy] = p.viewport.convertToViewportPoint(pt[0], pt[1]);
    } else {
      cx = r.left - pad + (r.width + pad * 2) * (h.includes('w') ? 0 : h.includes('e') ? 1 : 0.5);
      cy = r.top - pad + (r.height + pad * 2) * (h.includes('n') ? 0 : h.includes('s') ? 1 : 0.5);
    }
    p.overlay.appendChild(el('rect', { class: `handle handle-${h}`, 'data-handle': h, 'data-id': a.id, x: cx - size / 2, y: cy - size / 2, width: size, height: size, rx: 2 }));
  }
}

export function renderTempRect(p: PageView, r: { left: number; top: number; width: number; height: number }, cls = 'temp-rect') {
  p.overlay.appendChild(el('rect', { class: cls, x: r.left, y: r.top, width: r.width, height: r.height }));
}
