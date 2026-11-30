// Appearance streams (/AP /N) so every PDF reader draws the annotations the way Inkseal shows them.
import { PDFDict, PDFDocument, PDFFont, PDFImage, PDFRef, StandardFonts } from 'pdf-lib';
import type { Annotation, RGB } from '../shared/model';
import { FREETEXT_PAD, LINE_HEIGHT, lineArrows, smoothPath, wrapText } from '../shared/geometry';
import { fmt, rgbOp } from './util';

export class FontCache {
  private fonts = new Map<string, PDFFont>();
  constructor(private doc: PDFDocument) {}
  async get(name: StandardFonts = StandardFonts.Helvetica): Promise<PDFFont> {
    let f = this.fonts.get(name);
    if (!f) {
      f = await this.doc.embedFont(name);
      this.fonts.set(name, f);
    }
    return f;
  }
  async flush(): Promise<void> {
    for (const f of this.fonts.values()) await f.embed();
  }
}

/** Replaces characters the WinAnsi-encoded standard fonts cannot show. */
export function winAnsiSafe(font: PDFFont, s: string): string {
  let out = '';
  for (const ch of s) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += '?';
    }
  }
  return out;
}

export function textOps(font: PDFFont, fontKey: string, size: number, x: number, y: number, s: string): string {
  const hex = font.encodeText(winAnsiSafe(font, s)).toString();
  return `BT /${fontKey} ${fmt(size)} Tf ${fmt(x)} ${fmt(y)} Td ${hex} Tj ET`;
}

function quadPath(q: number[], i: number): string {
  // QuadPoints order: UL, UR, LL, LR. Path UL -> UR -> LR -> LL.
  const [x1, y1, x2, y2, x3, y3, x4, y4] = q.slice(i, i + 8);
  return `${fmt(x1)} ${fmt(y1)} m ${fmt(x2)} ${fmt(y2)} l ${fmt(x4)} ${fmt(y4)} l ${fmt(x3)} ${fmt(y3)} l h`;
}

function ellipse(x1: number, y1: number, x2: number, y2: number): string {
  const k = 0.5522847498;
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = (x2 - x1) / 2, ry = (y2 - y1) / 2;
  const ox = rx * k, oy = ry * k;
  const f = fmt;
  return [
    `${f(cx - rx)} ${f(cy)} m`,
    `${f(cx - rx)} ${f(cy + oy)} ${f(cx - ox)} ${f(cy + ry)} ${f(cx)} ${f(cy + ry)} c`,
    `${f(cx + ox)} ${f(cy + ry)} ${f(cx + rx)} ${f(cy + oy)} ${f(cx + rx)} ${f(cy)} c`,
    `${f(cx + rx)} ${f(cy - oy)} ${f(cx + ox)} ${f(cy - ry)} ${f(cx)} ${f(cy - ry)} c`,
    `${f(cx - ox)} ${f(cy - ry)} ${f(cx - rx)} ${f(cy - oy)} ${f(cx - rx)} ${f(cy)} c h`,
  ].join(' ');
}

export function inkPathOps(flat: number[]): string {
  const { start, segs, end } = smoothPath(flat);
  let s = `${fmt(start[0])} ${fmt(start[1])} m`;
  if (!end) {
    // A single dot: tiny segment so round caps draw a point.
    return s + ` ${fmt(start[0] + 0.01)} ${fmt(start[1])} l`;
  }
  let p0 = start;
  for (const { c, p } of segs) {
    const c1 = [p0[0] + (2 / 3) * (c[0] - p0[0]), p0[1] + (2 / 3) * (c[1] - p0[1])];
    const c2 = [p[0] + (2 / 3) * (c[0] - p[0]), p[1] + (2 / 3) * (c[1] - p[1])];
    s += ` ${fmt(c1[0])} ${fmt(c1[1])} ${fmt(c2[0])} ${fmt(c2[1])} ${fmt(p[0])} ${fmt(p[1])} c`;
    p0 = p;
  }
  return s + ` ${fmt(end[0])} ${fmt(end[1])} l`;
}

export interface AppearanceContext {
  doc: PDFDocument;
  fonts: FontCache;
  /** Embedded images by annotation id (for image annotations). */
  images: Map<string, PDFImage>;
}

/** Builds the normal appearance stream for an annotation and returns its ref. */
export async function buildAppearance(ann: Annotation, ac: AppearanceContext): Promise<PDFRef | null> {
  const { doc } = ac;
  const ctx = doc.context;
  const [x1, y1, x2, y2] = ann.rect;
  const resources: Record<string, any> = {};
  const gs: Record<string, any> = {};
  let ops: string[] = [];
  const op = ann.opacity ?? 1;

  const useAlpha = (blend?: string) => {
    const d: Record<string, any> = { Type: 'ExtGState', CA: op, ca: op };
    if (blend) d.BM = blend;
    gs.GS0 = ctx.obj(d);
    ops.push('/GS0 gs');
  };

  switch (ann.type) {
    case 'highlight': {
      useAlpha('Multiply');
      ops.push(rgbOp(ann.color, false));
      for (let i = 0; i + 7 < ann.quads.length; i += 8) ops.push(quadPath(ann.quads, i), 'f');
      break;
    }
    case 'underline':
    case 'strikeout':
    case 'squiggly': {
      if (op < 1) useAlpha();
      ops.push(rgbOp(ann.color, true));
      for (let i = 0; i + 7 < ann.quads.length; i += 8) {
        const [qx1, qy1, qx2, qy2, qx3, qy3] = ann.quads.slice(i, i + 6);
        const h = Math.abs(qy1 - qy3);
        const w = Math.max(0.5, h / 14);
        ops.push(`${fmt(w)} w`);
        if (ann.type === 'squiggly') {
          const amp = Math.max(0.8, h / 12);
          const step = amp * 2;
          const y = Math.min(qy3, qy1) + amp;
          let s = `${fmt(qx1)} ${fmt(y)} m`;
          let up = true;
          for (let x = qx1 + step; x <= qx2 + 0.01; x += step, up = !up) s += ` ${fmt(x)} ${fmt(up ? y + amp : y - amp)} l`;
          ops.push(s, 'S');
        } else {
          const base = Math.min(qy1, qy3);
          const y = ann.type === 'underline' ? base + w : base + h * 0.42;
          ops.push(`${fmt(qx1)} ${fmt(y)} m ${fmt(qx2)} ${fmt(y)} l S`);
        }
        void qy2;
      }
      break;
    }
    case 'ink': {
      if (op < 1) useAlpha();
      ops.push(rgbOp(ann.color, true), `${fmt(ann.width)} w 1 J 1 j`);
      for (const p of ann.paths) ops.push(inkPathOps(p), 'S');
      break;
    }
    case 'square':
    case 'circle': {
      if (op < 1) useAlpha();
      const h = ann.width / 2;
      const r = [x1 + h, y1 + h, x2 - h, y2 - h];
      ops.push(rgbOp(ann.color, true), `${fmt(ann.width)} w`);
      if (ann.fill) ops.push(rgbOp(ann.fill, false));
      const path = ann.type === 'square'
        ? `${fmt(r[0])} ${fmt(r[1])} ${fmt(r[2] - r[0])} ${fmt(r[3] - r[1])} re`
        : ellipse(r[0], r[1], r[2], r[3]);
      ops.push(path, ann.fill ? (ann.width > 0 ? 'B' : 'f') : 'S');
      break;
    }
    case 'line': {
      if (op < 1) useAlpha();
      const [lx1, ly1, lx2, ly2] = ann.points;
      ops.push(rgbOp(ann.color, true), `${fmt(ann.width)} w 1 J 1 j`);
      ops.push(`${fmt(lx1)} ${fmt(ly1)} m ${fmt(lx2)} ${fmt(ly2)} l S`);
      const { start, end } = lineArrows(ann);
      for (const [tip, head] of [[[lx1, ly1], start], [[lx2, ly2], end]] as const) {
        if (!head) continue;
        ops.push(`${fmt(head[0][0])} ${fmt(head[0][1])} m ${fmt(tip[0])} ${fmt(tip[1])} l ${fmt(head[1][0])} ${fmt(head[1][1])} l S`);
      }
      break;
    }
    case 'freetext': {
      const font = await ac.fonts.get(StandardFonts.Helvetica);
      resources.Font = { Helv: font.ref };
      if (op < 1) useAlpha();
      if (ann.fill) ops.push(rgbOp(ann.fill, false), `${fmt(x1)} ${fmt(y1)} ${fmt(x2 - x1)} ${fmt(y2 - y1)} re f`);
      if (ann.border) ops.push(rgbOp(ann.color, true), `1 w ${fmt(x1 + 0.5)} ${fmt(y1 + 0.5)} ${fmt(x2 - x1 - 1)} ${fmt(y2 - y1 - 1)} re S`);
      const fs = ann.fontSize;
      const lines = wrapText(ann.text, x2 - x1 - 2 * FREETEXT_PAD, (s) => font.widthOfTextAtSize(winAnsiSafe(font, s), fs));
      ops.push(`${fmt(x1)} ${fmt(y1)} ${fmt(x2 - x1)} ${fmt(y2 - y1)} re W n`, rgbOp(ann.color, false));
      let y = y2 - FREETEXT_PAD - fs * 0.8;
      for (const line of lines) {
        if (line) ops.push(textOps(font, 'Helv', fs, x1 + FREETEXT_PAD, y, line));
        y -= fs * LINE_HEIGHT;
      }
      break;
    }
    case 'note': {
      ops.push(...noteIcon(x1, y1, x2, y2, ann.color));
      break;
    }
    case 'image': {
      const img = ac.images.get(ann.id);
      if (!img) return null;
      if (op < 1) useAlpha();
      resources.XObject = { Im0: img.ref };
      ops.push(`q ${fmt(x2 - x1)} 0 0 ${fmt(y2 - y1)} ${fmt(x1)} ${fmt(y1)} cm /Im0 Do Q`);
      break;
    }
  }

  if (Object.keys(gs).length) resources.ExtGState = gs;
  const content = ops.join('\n');
  const stream = ctx.flateStream(content, {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: [x1, y1, x2, y2],
    Resources: ctx.obj(resources) as PDFDict,
  });
  return ctx.register(stream);
}

function noteIcon(x1: number, y1: number, x2: number, y2: number, color: RGB): string[] {
  const w = x2 - x1, h = y2 - y1;
  const f = fmt;
  const bx1 = x1 + w * 0.08, bx2 = x2 - w * 0.08, by1 = y1 + h * 0.28, by2 = y2 - h * 0.08;
  const r = Math.min(w, h) * 0.12;
  // Rounded speech bubble with a tail.
  const bubble = [
    `${f(bx1 + r)} ${f(by2)} m`,
    `${f(bx2 - r)} ${f(by2)} l ${f(bx2)} ${f(by2)} ${f(bx2)} ${f(by2)} ${f(bx2)} ${f(by2 - r)} c`,
    `${f(bx2)} ${f(by1 + r)} l ${f(bx2)} ${f(by1)} ${f(bx2)} ${f(by1)} ${f(bx2 - r)} ${f(by1)} c`,
    `${f(x1 + w * 0.42)} ${f(by1)} l ${f(x1 + w * 0.2)} ${f(y1 + h * 0.06)} l ${f(x1 + w * 0.28)} ${f(by1)} l`,
    `${f(bx1 + r)} ${f(by1)} l ${f(bx1)} ${f(by1)} ${f(bx1)} ${f(by1)} ${f(bx1)} ${f(by1 + r)} c`,
    `${f(bx1)} ${f(by2 - r)} l ${f(bx1)} ${f(by2)} ${f(bx1)} ${f(by2)} ${f(bx1 + r)} ${f(by2)} c h`,
  ].join(' ');
  const lines: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const ly = by2 - (by2 - by1) * (i / 4);
    lines.push(`${f(bx1 + w * 0.14)} ${f(ly)} m ${f(bx2 - w * 0.14)} ${f(ly)} l`);
  }
  return [rgbOp(color, false), '0.25 0.25 0.25 RG 0.8 w', bubble, 'B', `${f(Math.max(0.6, w / 20))} w`, ...lines, 'S'];
}
