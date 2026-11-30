// Reads the annotations Inkseal can edit into the shared model, and produces a "display copy" of the
// PDF without them (the webview draws those itself, everything else is rendered by pdf.js).
import { inflateSync } from 'zlib';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream } from 'pdf-lib';
import type { Annotation, RGB, Reply, ReviewState, StatusChange } from '../shared/model';
import { computeRect } from '../shared/geometry';
import { getArray, getDict, getName, getNumber, getText, lookup, normRect, numbers, parsePdfDate, toRGB } from './util';
import { encodePng } from './png';

export interface ManagedEntry {
  ref: PDFRef;
  page: number;
  popup?: PDFRef;
  /** JSON of the annotation as imported, without replies/statuses (change detection). */
  snapshot: string;
  replies: Map<string, { ref: PDFRef; snapshot: string }>;
  statuses: Map<string, { ref: PDFRef; snapshot: string }>;
}

export interface ImportResult {
  annotations: Annotation[];
  managed: Map<string, ManagedEntry>;
  pageCount: number;
}

const SUPPORTED = new Set(['Text', 'FreeText', 'Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Ink', 'Square', 'Circle', 'Line', 'Stamp']);

export function snapshotOf(a: Annotation): string {
  const { replies, statuses, quote, ...rest } = a as any;
  void replies; void statuses; void quote;
  return JSON.stringify(rest, Object.keys(rest).sort());
}

export function snapshotReply(r: Reply | StatusChange): string {
  return JSON.stringify(r, Object.keys(r).sort());
}

interface RawAnnot {
  ref: PDFRef;
  dict: PDFDict;
  page: number;
  subtype: string;
}

export async function importAnnotations(doc: PDFDocument): Promise<ImportResult> {
  const ctx = doc.context;
  const pages = doc.getPages();
  const all: RawAnnot[] = [];
  pages.forEach((page, pi) => {
    const annots = getArray(ctx, page.node, 'Annots');
    if (!annots) return;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      if (!(ref instanceof PDFRef)) continue;
      const dict = ctx.lookup(ref);
      if (!(dict instanceof PDFDict)) continue;
      all.push({ ref, dict, page: pi, subtype: getName(ctx, dict, 'Subtype') ?? '' });
    }
  });

  const byTag = new Map(all.map((a) => [a.ref.tag, a]));
  const children = new Map<string, RawAnnot[]>();
  const popups = new Map<string, PDFRef>();
  const isChild = new Set<string>();
  for (const a of all) {
    const irt = a.dict.get(PDFName.of('IRT'));
    if (irt instanceof PDFRef && a.subtype === 'Text' && getName(ctx, a.dict, 'RT') !== 'Group') {
      const list = children.get(irt.tag) ?? [];
      list.push(a);
      children.set(irt.tag, list);
      isChild.add(a.ref.tag);
    }
    if (a.subtype === 'Popup') {
      const parent = a.dict.get(PDFName.of('Parent'));
      if (parent instanceof PDFRef) popups.set(parent.tag, a.ref);
    }
  }

  const annotations: Annotation[] = [];
  const managed = new Map<string, ManagedEntry>();
  const usedIds = new Set<string>();

  for (const raw of all) {
    if (!SUPPORTED.has(raw.subtype) || isChild.has(raw.ref.tag)) continue;
    let id = getText(ctx, raw.dict, 'NM') || `ref-${raw.ref.objectNumber}-${raw.ref.generationNumber}`;
    if (usedIds.has(id)) id = `${id}~${raw.ref.objectNumber}`;
    const ann = convert(doc, raw, id);
    if (!ann) continue;
    usedIds.add(id);

    const entry: ManagedEntry = {
      ref: raw.ref,
      page: raw.page,
      popup: popups.get(raw.ref.tag),
      snapshot: snapshotOf(ann),
      replies: new Map(),
      statuses: new Map(),
    };
    const kids = (children.get(raw.ref.tag) ?? []).slice();
    kids.sort((a, b) => dateOf(ctx, a.dict).localeCompare(dateOf(ctx, b.dict)));
    for (const k of kids) {
      let kid = getText(ctx, k.dict, 'NM') || `ref-${k.ref.objectNumber}-${k.ref.generationNumber}`;
      if (usedIds.has(kid)) kid = `${kid}~${k.ref.objectNumber}`;
      usedIds.add(kid);
      const author = getText(ctx, k.dict, 'T') ?? '';
      const date = dateOf(ctx, k.dict);
      const state = getText(ctx, k.dict, 'State') ?? getName(ctx, k.dict, 'State');
      if (state) {
        const s: StatusChange = { id: kid, state: normalizeState(state), author, date };
        ann.statuses.push(s);
        entry.statuses.set(kid, { ref: k.ref, snapshot: snapshotReply(s) });
      } else {
        const r: Reply = { id: kid, author, date, contents: getText(ctx, k.dict, 'Contents') ?? '' };
        ann.replies.push(r);
        entry.replies.set(kid, { ref: k.ref, snapshot: snapshotReply(r) });
      }
    }
    annotations.push(ann);
    managed.set(id, entry);
  }
  void byTag;
  return { annotations, managed, pageCount: pages.length };
}

function normalizeState(s: string): ReviewState {
  const v = s.toLowerCase();
  if (v === 'accepted') return 'Accepted';
  if (v === 'rejected') return 'Rejected';
  if (v === 'cancelled') return 'Cancelled';
  if (v === 'completed') return 'Completed';
  return 'None';
}

function dateOf(ctx: PDFDocument['context'], d: PDFDict): string {
  return parsePdfDate(getText(ctx, d, 'M')) ?? parsePdfDate(getText(ctx, d, 'CreationDate')) ?? new Date(0).toISOString();
}

const YELLOW: RGB = [1, 0.85, 0.2];

function convert(doc: PDFDocument, raw: RawAnnot, id: string): Annotation | null {
  const ctx = doc.context;
  const d = raw.dict;
  const rect = normRect(numbers(ctx, getArray(ctx, d, 'Rect')));
  const color = toRGB(numbers(ctx, getArray(ctx, d, 'C')), [0, 0, 0]);
  const base = {
    id,
    page: raw.page,
    rect,
    color,
    opacity: getNumber(ctx, d, 'CA') ?? 1,
    author: getText(ctx, d, 'T') ?? '',
    date: dateOf(ctx, d),
    contents: getText(ctx, d, 'Contents') ?? '',
    replies: [] as Reply[],
    statuses: [] as StatusChange[],
  };
  const bs = getDict(ctx, d, 'BS');
  const border = numbers(ctx, getArray(ctx, d, 'Border'));
  const width = (bs && getNumber(ctx, bs, 'W')) ?? (border.length >= 3 ? border[2] : 1);

  switch (raw.subtype) {
    case 'Highlight':
    case 'Underline':
    case 'StrikeOut':
    case 'Squiggly': {
      let quads = numbers(ctx, getArray(ctx, d, 'QuadPoints'));
      if (quads.length < 8) quads = [rect[0], rect[3], rect[2], rect[3], rect[0], rect[1], rect[2], rect[1]];
      const type = ({ Highlight: 'highlight', Underline: 'underline', StrikeOut: 'strikeout', Squiggly: 'squiggly' } as const)[raw.subtype];
      const a = { ...base, type, quads, color: toRGB(numbers(ctx, getArray(ctx, d, 'C')), type === 'highlight' ? YELLOW : [1, 0, 0]) } as Annotation;
      a.rect = computeRect(a);
      return a;
    }
    case 'Ink': {
      const list = getArray(ctx, d, 'InkList');
      const paths: number[][] = [];
      if (list) for (let i = 0; i < list.size(); i++) paths.push(numbers(ctx, lookup(ctx, list.get(i)) as PDFArray));
      return { ...base, type: 'ink', paths: paths.filter((p) => p.length >= 2), width };
    }
    case 'Square':
    case 'Circle': {
      const ic = numbers(ctx, getArray(ctx, d, 'IC'));
      return { ...base, type: raw.subtype === 'Square' ? 'square' : 'circle', width, fill: ic.length ? toRGB(ic, [1, 1, 1]) : null };
    }
    case 'Line': {
      const l = numbers(ctx, getArray(ctx, d, 'L'));
      if (l.length < 4) return null;
      const le = getArray(ctx, d, 'LE');
      const ends = le ? [0, 1].map((i) => (lookup(ctx, le.get(i)) as PDFName | undefined)?.decodeText?.() ?? 'None') : ['None', 'None'];
      const isArrow = (s: string) => /Arrow/i.test(s);
      return { ...base, type: 'line', points: [l[0], l[1], l[2], l[3]], width, arrowStart: isArrow(ends[0]), arrowEnd: isArrow(ends[1]) };
    }
    case 'FreeText': {
      const da = getText(ctx, d, 'DA') ?? '';
      const fsM = /([\d.]+)\s+Tf/.exec(da);
      const rgM = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/.exec(da);
      const gM = /([\d.]+)\s+g(\s|$)/.exec(da);
      const textColor: RGB = rgM ? [+rgM[1], +rgM[2], +rgM[3]] : gM ? [+gM[1], +gM[1], +gM[1]] : [0, 0, 0];
      const c = numbers(ctx, getArray(ctx, d, 'C'));
      return {
        ...base,
        type: 'freetext',
        color: textColor,
        text: base.contents,
        contents: '',
        fontSize: fsM ? Math.max(4, +fsM[1]) : 12,
        fill: c.length ? toRGB(c, [1, 1, 1]) : null,
        border: (bs ? getNumber(ctx, bs, 'W') ?? 1 : border.length >= 3 ? border[2] : 0) > 0,
      };
    }
    case 'Text':
      return { ...base, type: 'note', color: toRGB(numbers(ctx, getArray(ctx, d, 'C')), YELLOW) };
    case 'Stamp': {
      const img = extractStampImage(doc, d);
      if (!img) return null;
      return { ...base, type: 'image', data: img.data, mime: img.mime, signature: getName(ctx, d, 'Name') === 'Signature' };
    }
  }
  return null;
}

/** Pulls the image out of a stamp appearance made of a single image XObject (as Inkseal writes them). */
function extractStampImage(doc: PDFDocument, d: PDFDict): { data: string; mime: 'image/png' | 'image/jpeg' } | null {
  const ctx = doc.context;
  const ap = getDict(ctx, d, 'AP');
  const n = ap && lookup(ctx, ap.get(PDFName.of('N')));
  if (!(n instanceof PDFStream)) return null;
  const res = getDict(ctx, n.dict, 'Resources');
  const xo = res && getDict(ctx, res, 'XObject');
  if (!xo) return null;
  const keys = xo.keys();
  if (keys.length !== 1) return null;
  const img = lookup(ctx, xo.get(keys[0]));
  if (!(img instanceof PDFRawStream) || getName(ctx, img.dict, 'Subtype') !== 'Image') return null;
  const filter = getName(ctx, img.dict, 'Filter');
  if (filter === 'DCTDecode') return { data: Buffer.from(img.contents).toString('base64'), mime: 'image/jpeg' };
  if (filter !== 'FlateDecode') return null;
  try {
    const w = getNumber(ctx, img.dict, 'Width') ?? 0;
    const h = getNumber(ctx, img.dict, 'Height') ?? 0;
    const bpc = getNumber(ctx, img.dict, 'BitsPerComponent') ?? 8;
    const cs = getName(ctx, img.dict, 'ColorSpace');
    if (bpc !== 8 || (cs !== 'DeviceRGB' && cs !== 'DeviceGray') || !w || !h) return null;
    const comps = cs === 'DeviceRGB' ? 3 : 1;
    const pix = decodeImage(img, w, comps);
    let alpha: Uint8Array | null = null;
    const smask = lookup(ctx, img.dict.get(PDFName.of('SMask')));
    if (smask instanceof PDFRawStream) alpha = decodeImage(smask, w, 1);
    if (pix.length < w * h * comps) return null;
    return { data: encodePng(w, h, pix, comps, alpha).toString('base64'), mime: 'image/png' };
  } catch {
    return null;
  }
}

function decodeImage(s: PDFRawStream, width: number, comps: number): Uint8Array {
  const parms = s.dict.lookup(PDFName.of('DecodeParms'));
  let data: Uint8Array;
  try {
    data = inflateSync(Buffer.from(s.contents));
  } catch {
    data = decodePDFRawStream(s).decode();
  }
  const predictor = parms instanceof PDFDict ? (parms.lookup(PDFName.of('Predictor')) as any)?.asNumber?.() ?? 1 : 1;
  if (predictor >= 10) return unPredictPng(data, width * comps, comps);
  return data;
}

function unPredictPng(data: Uint8Array, rowBytes: number, bpp: number): Uint8Array {
  const rows = Math.floor(data.length / (rowBytes + 1));
  const out = new Uint8Array(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    const f = data[r * (rowBytes + 1)];
    const src = r * (rowBytes + 1) + 1;
    const dst = r * rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const x = data[src + i];
      const a = i >= bpp ? out[dst + i - bpp] : 0;
      const b = r > 0 ? out[dst - rowBytes + i] : 0;
      const c = r > 0 && i >= bpp ? out[dst - rowBytes + i - bpp] : 0;
      let v = x;
      if (f === 1) v = x + a;
      else if (f === 2) v = x + b;
      else if (f === 3) v = x + ((a + b) >> 1);
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[dst + i] = v & 0xff;
    }
  }
  return out;
}

/** Display copy: the same PDF without the annotations Inkseal draws itself. */
export async function displayCopy(bytes: Uint8Array, managed: Map<string, ManagedEntry>): Promise<Uint8Array> {
  if (managed.size === 0) return bytes;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const ctx = doc.context;
  const hide = new Set<string>();
  for (const e of managed.values()) {
    hide.add(e.ref.tag);
    if (e.popup) hide.add(e.popup.tag);
    for (const r of e.replies.values()) hide.add(r.ref.tag);
    for (const s of e.statuses.values()) hide.add(s.ref.tag);
  }
  for (const page of doc.getPages()) {
    const annots = getArray(ctx, page.node, 'Annots');
    if (!annots) continue;
    const keep = [];
    for (let i = 0; i < annots.size(); i++) {
      const r = annots.get(i);
      if (!(r instanceof PDFRef && hide.has(r.tag))) keep.push(r);
    }
    page.node.set(PDFName.of('Annots'), ctx.obj(keep));
  }
  return doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
}
