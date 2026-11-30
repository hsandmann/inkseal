// Incremental update writer: appends new and modified objects to the original bytes, followed by a
// cross-reference section that points back to the previous one (/Prev). Earlier revisions, and so
// earlier digital signatures, stay byte-for-byte intact.

import { deflateSync } from 'zlib';
import { randomBytes } from 'crypto';
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFObject, PDFRef } from 'pdf-lib';

export class ChangeTracker {
  readonly baseMax: number;
  private modified = new Map<string, PDFRef>();

  constructor(readonly doc: PDFDocument, original: Uint8Array) {
    // pdf-lib drops object-stream containers (and the xref stream) when loading, so its largest
    // object number can be lower than numbers already used in the file. Start above /Size.
    const size = trailerSize(original);
    if (size - 1 > doc.context.largestObjectNumber) doc.context.largestObjectNumber = size - 1;
    this.baseMax = doc.context.largestObjectNumber;
  }

  touch(ref: PDFRef): void {
    this.modified.set(ref.tag, ref);
  }

  /** Refs to write: every object created after loading plus the ones marked as modified. */
  refs(): PDFRef[] {
    const out = new Map<string, PDFRef>(this.modified);
    for (const [ref] of this.doc.context.enumerateIndirectObjects()) {
      if (ref.objectNumber > this.baseMax) out.set(ref.tag, ref);
    }
    return [...out.values()].sort((a, b) => a.objectNumber - b.objectNumber);
  }

  get hasChanges(): boolean {
    return this.refs().length > 0;
  }
}

const enc = new TextEncoder();

function serialize(obj: PDFObject): Uint8Array {
  const buf = new Uint8Array(obj.sizeInBytes());
  obj.copyBytesInto(buf, 0);
  return buf;
}

/** Offset of the last `startxref` value and whether it points to a cross-reference stream. */
export function lastXref(bytes: Uint8Array): { offset: number; isStream: boolean } {
  const tailStart = Math.max(0, bytes.length - 2048);
  const tail = Buffer.from(bytes.subarray(tailStart)).toString('latin1');
  const idx = tail.lastIndexOf('startxref');
  if (idx < 0) throw new Error('startxref not found');
  const m = /startxref\s+(\d+)/.exec(tail.slice(idx));
  if (!m) throw new Error('Malformed startxref');
  const offset = parseInt(m[1], 10);
  const head = Buffer.from(bytes.subarray(offset, offset + 32)).toString('latin1');
  return { offset, isStream: !/^\s*xref/.test(head) };
}

/** /Size of the newest trailer (or xref stream dictionary). */
export function trailerSize(bytes: Uint8Array): number {
  try {
    const { offset, isStream } = lastXref(bytes);
    let region: string;
    if (isStream) {
      region = Buffer.from(bytes.subarray(offset, offset + 4096)).toString('latin1');
      region = region.slice(0, Math.max(0, region.indexOf('stream')) || region.length);
    } else {
      const tail = Buffer.from(bytes.subarray(offset)).toString('latin1');
      region = tail.slice(tail.indexOf('trailer'));
    }
    const m = /\/Size\s+(\d+)/.exec(region);
    return m ? parseInt(m[1], 10) : 0;
  } catch {
    return 0;
  }
}

export interface IncrementalResult {
  bytes: Uint8Array;
  /** Offset of each written object, by ref tag ("12 0 R"). */
  offsets: Map<string, number>;
}

export function writeIncremental(original: Uint8Array, tracker: ChangeTracker): IncrementalResult {
  const { doc } = tracker;
  const ctx = doc.context;
  const refs = tracker.refs();
  const prev = lastXref(original);

  const chunks: Uint8Array[] = [original];
  let pos = original.length;
  const push = (b: Uint8Array) => {
    chunks.push(b);
    pos += b.length;
  };
  if (original[original.length - 1] !== 0x0a && original[original.length - 1] !== 0x0d) push(enc.encode('\n'));

  const offsets = new Map<string, number>();
  for (const ref of refs) {
    const obj = ctx.lookup(ref);
    if (!obj) continue;
    offsets.set(ref.tag, pos);
    push(enc.encode(`${ref.objectNumber} ${ref.generationNumber} obj\n`));
    push(serialize(obj));
    push(enc.encode('\nendobj\n'));
  }

  const trailer = ctx.trailerInfo;
  let size = Math.max(ctx.largestObjectNumber, ...refs.map((r) => r.objectNumber)) + 1;

  let id: PDFArray | undefined;
  const oldId = trailer.ID instanceof PDFArray ? trailer.ID : undefined;
  if (oldId && oldId.size() >= 1) {
    id = ctx.obj([oldId.get(0), PDFHexString.of(randomBytes(16).toString('hex'))]) as PDFArray;
  }

  const entries = [...offsets.entries()]
    .map(([tag, off]) => {
      const [n, g] = tag.split(' ').map(Number);
      return { n, g, off };
    })
    .sort((a, b) => a.n - b.n);

  if (!prev.isStream) {
    const xrefPos = pos;
    let s = 'xref\n';
    for (const sub of subsections(entries)) {
      s += `${sub[0].n} ${sub.length}\n`;
      for (const e of sub) s += `${String(e.off).padStart(10, '0')} ${String(e.g).padStart(5, '0')} n\r\n`;
    }
    s += 'trailer\n';
    const parts = [`/Size ${size}`, `/Root ${trailer.Root}`, `/Prev ${prev.offset}`];
    if (trailer.Info) parts.push(`/Info ${trailer.Info}`);
    if (id) parts.push(`/ID ${id.toString()}`);
    s += `<< ${parts.join(' ')} >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    push(enc.encode(s));
  } else {
    // Cross-reference stream (the object itself takes the next free number).
    const xrefNum = size;
    size += 1;
    const xrefPos = pos;
    entries.push({ n: xrefNum, g: 0, off: xrefPos });
    const data = Buffer.alloc(entries.length * 7);
    entries.forEach((e, i) => {
      data[i * 7] = 1;
      data.writeUInt32BE(e.off, i * 7 + 1);
      data.writeUInt16BE(e.g, i * 7 + 5);
    });
    const index: number[] = [];
    for (const sub of subsections(entries)) index.push(sub[0].n, sub.length);
    const z = deflateSync(data);
    const parts = [
      '/Type /XRef',
      `/Size ${size}`,
      `/Root ${trailer.Root}`,
      `/Prev ${prev.offset}`,
      `/Index [${index.join(' ')}]`,
      '/W [1 4 2]',
      '/Filter /FlateDecode',
      `/Length ${z.length}`,
    ];
    if (trailer.Info) parts.push(`/Info ${trailer.Info}`);
    if (id) parts.push(`/ID ${id.toString()}`);
    push(enc.encode(`${xrefNum} 0 obj\n<< ${parts.join(' ')} >>\nstream\n`));
    push(z);
    push(enc.encode(`\nendstream\nendobj\nstartxref\n${xrefPos}\n%%EOF\n`));
  }

  const out = new Uint8Array(pos);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return { bytes: out, offsets };
}

function subsections<T extends { n: number }>(entries: T[]): T[][] {
  const subs: T[][] = [];
  for (const e of entries) {
    const last = subs[subs.length - 1];
    if (last && last[last.length - 1].n + 1 === e.n) last.push(e);
    else subs.push([e]);
  }
  return subs;
}

/** Number value helper. */
export function num(o: PDFObject | undefined, fallback = 0): number {
  return o instanceof PDFNumber ? o.asNumber() : fallback;
}

export { PDFName };
