// Page structure edits: insert pages from other PDFs or images, reorder, rotate and delete.
// The new order is written as a flat page tree in the same incremental update as the annotations,
// so the original bytes (and earlier signatures) stay untouched.
import { degrees, PDFDocument, PDFName, PDFNumber, PDFPage, PDFPageLeaf, PDFPageTree, PDFRef } from 'pdf-lib';
import type { PageSlot } from '../shared/model';
import type { ChangeTracker } from './incremental';

const INHERITABLE = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];

export type SourceDocs = Map<string, PDFDocument>;

/**
 * Rebuilds the page tree of `doc` in the order given by `layout`. Pages from other sources are
 * copied in. Returns the pages in their new order.
 */
export async function applyLayout(doc: PDFDocument, layout: PageSlot[], sources: SourceDocs, tracker?: ChangeTracker): Promise<PDFPage[]> {
  const ctx = doc.context;
  const own = doc.getPages();

  // Copy every page needed from each inserted source in one pass per source.
  const copied = new Map<string, PDFPage>();
  const bySource = new Map<string, number[]>();
  for (const s of layout) {
    if (s.src === '') continue;
    const list = bySource.get(s.src) ?? [];
    if (!list.includes(s.index)) list.push(s.index);
    bySource.set(s.src, list);
  }
  for (const [src, indices] of bySource) {
    const srcDoc = sources.get(src);
    if (!srcDoc) throw new Error(`Missing inserted document ${src}`);
    const pages = await doc.copyPages(srcDoc, indices);
    indices.forEach((idx, i) => copied.set(`${src}:${idx}`, pages[i]));
  }

  const rootRef = doc.catalog.get(PDFName.of('Pages'));
  if (!(rootRef instanceof PDFRef)) throw new Error('Page tree root is not an indirect object');
  const tree = PDFPageTree.withContext(ctx);

  const kids: PDFRef[] = [];
  const used = new Set<string>();
  for (const s of layout) {
    const page = s.src === '' ? own[s.index] : copied.get(`${s.src}:${s.index}`);
    if (!page) throw new Error(`Page ${s.index + 1} not found`);
    if (used.has(page.ref.tag)) throw new Error('The same page appears twice in the layout');
    used.add(page.ref.tag);
    const node: PDFPageLeaf = page.node;
    // Attributes inherited from intermediate nodes move into the page, since the tree is flattened.
    for (const key of INHERITABLE) {
      const name = PDFName.of(key);
      if (node.get(name) === undefined) {
        const v = node.getInheritableAttribute(name);
        if (v !== undefined) node.set(name, v);
      }
    }
    node.set(PDFName.of('Parent'), rootRef);
    const extra = ((s.rotate % 360) + 360) % 360;
    if (extra) {
      const cur = node.get(PDFName.of('Rotate'));
      const base = cur instanceof PDFNumber ? cur.asNumber() : 0;
      page.setRotation(degrees((((base + extra) % 360) + 360) % 360));
    }
    tracker?.touch(page.ref);
    kids.push(page.ref);
  }
  tree.set(PDFName.of('Kids'), ctx.obj(kids));
  tree.set(PDFName.of('Count'), PDFNumber.of(kids.length));
  ctx.assign(rootRef, tree);
  tracker?.touch(rootRef);

  // pdf-lib caches the page list; recompute it from the new tree.
  (doc as any).pageCache.invalidate();
  return doc.getPages();
}

export function isPdf(b: Uint8Array): boolean {
  const head = Buffer.from(b.subarray(0, 1024)).toString('latin1');
  return head.includes('%PDF-');
}
export function isPng(b: Uint8Array): boolean {
  return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
}
export function isJpeg(b: Uint8Array): boolean {
  return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

/**
 * One-page PDF holding the image, as wide as the reference page (its height when the image is
 * landscape) and as tall as the image's aspect ratio requires, so the image fills the page.
 */
export async function imageToPdf(bytes: Uint8Array, refSize: [number, number]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const img = isPng(bytes) ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  const [rw, rh] = [Math.min(...refSize), Math.max(...refSize)];
  const landscape = img.width > img.height;
  const w = landscape ? rh : rw;
  const h = (w * img.height) / img.width;
  const page = doc.addPage([w, h]);
  page.drawImage(img, { x: 0, y: 0, width: w, height: h });
  return doc.save();
}

/** Validates a dropped or picked file and returns it as PDF bytes plus its page count. */
export async function toSourcePdf(bytes: Uint8Array, refSize: [number, number]): Promise<{ pdf: Uint8Array; pageCount: number }> {
  let pdf: Uint8Array;
  if (isPdf(bytes)) pdf = bytes;
  else if (isPng(bytes) || isJpeg(bytes)) pdf = await imageToPdf(bytes, refSize);
  else throw new Error('unsupported');
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdf, { updateMetadata: false });
  } catch (e: any) {
    if (/encrypt/i.test(String(e?.message))) throw new Error('encrypted');
    throw e;
  }
  if (doc.isEncrypted) throw new Error('encrypted');
  const pageCount = doc.getPageCount();
  if (!pageCount) throw new Error('empty');
  return { pdf, pageCount };
}

export async function loadSources(sources: Map<string, Uint8Array>, layout: PageSlot[]): Promise<SourceDocs> {
  const out: SourceDocs = new Map();
  for (const s of layout) {
    if (s.src === '' || out.has(s.src)) continue;
    const b = sources.get(s.src);
    if (!b) throw new Error(`Missing inserted document ${s.src}`);
    out.set(s.src, await PDFDocument.load(b, { updateMetadata: false }));
  }
  return out;
}
