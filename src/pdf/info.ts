// Document properties for the Info panel, read from the original file bytes.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFString, decodePDFRawStream } from 'pdf-lib';
import type { DocMetadata, PdfProperties } from '../shared/model';
import { getArray, getDict, getName, getNumber, getText, lookup, numbers, parsePdfDate } from './util';

const PAPERS: [string, number, number][] = [
  ['A0', 2384, 3370], ['A1', 1684, 2384], ['A2', 1191, 1684], ['A3', 842, 1191], ['A4', 595, 842], ['A5', 420, 595], ['A6', 298, 420],
  ['B4', 709, 1001], ['B5', 499, 709], ['Letter', 612, 792], ['Legal', 612, 1008], ['Tabloid', 792, 1224], ['Executive', 522, 756],
];

function paperName(w: number, h: number): string | null {
  const [a, b] = [Math.min(w, h), Math.max(w, h)];
  for (const [name, pw, ph] of PAPERS) if (Math.abs(a - pw) <= 3 && Math.abs(b - ph) <= 3) return name;
  return null;
}

export function emptyMetadata(): DocMetadata {
  return { title: '', author: '', subject: '', keywords: '' };
}

/** Title/author/subject/keywords from the Info dictionary, falling back to XMP. */
export function readMetadata(doc: PDFDocument, xmp: string | null): DocMetadata {
  const ctx = doc.context;
  const info = lookup(ctx, ctx.trailerInfo.Info);
  const fromInfo = (k: string) => (info instanceof PDFDict ? getText(ctx, info, k) ?? '' : '');
  const fromXmp = (re: RegExp) => {
    if (!xmp) return '';
    const m = re.exec(xmp);
    if (!m) return '';
    const inner = m[1];
    const li = /<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/.exec(inner);
    return decodeXml((li ? li[1] : inner).trim());
  };
  return {
    title: fromInfo('Title') || fromXmp(/<dc:title>([\s\S]*?)<\/dc:title>/),
    author: fromInfo('Author') || fromXmp(/<dc:creator>([\s\S]*?)<\/dc:creator>/),
    subject: fromInfo('Subject') || fromXmp(/<dc:description>([\s\S]*?)<\/dc:description>/),
    keywords: fromInfo('Keywords') || fromXmp(/<pdf:Keywords>([\s\S]*?)<\/pdf:Keywords>/),
  };
}

function decodeXml(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function readXmp(doc: PDFDocument): string | null {
  const m = lookup(doc.context, doc.catalog.get(PDFName.of('Metadata')));
  if (!(m instanceof PDFRawStream)) return null;
  try {
    return Buffer.from(decodePDFRawStream(m).decode()).toString('utf8');
  } catch {
    return null;
  }
}

export function readProperties(doc: PDFDocument | null, bytes: Uint8Array, encrypted: boolean): PdfProperties {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('latin1');
  const all = Buffer.from(bytes).toString('latin1');
  const linearized = /\/Linearized\s/.test(head);
  const eofs = (all.match(/%%EOF/g) ?? []).length;
  let version = /%PDF-(\d\.\d)/.exec(head)?.[1] ?? '?';

  const props: PdfProperties = {
    metadata: emptyMetadata(),
    creator: '',
    producer: '',
    created: null,
    modified: null,
    pdfVersion: version,
    fileSize: bytes.length,
    revisions: Math.max(1, eofs - (linearized ? 1 : 0)),
    linearized,
    pageCount: 0,
    pageSizes: [],
    encrypted,
    permissions: null,
    formFields: 0,
    attachments: [],
    fonts: [],
    tagged: false,
    pdfa: null,
  };
  if (!doc) return props;
  const ctx = doc.context;

  const catVersion = getName(ctx, doc.catalog, 'Version');
  if (catVersion && catVersion > version) version = catVersion;
  props.pdfVersion = version;

  const xmp = readXmp(doc);
  if (!encrypted) props.metadata = readMetadata(doc, xmp);
  const info = lookup(ctx, ctx.trailerInfo.Info);
  if (info instanceof PDFDict && !encrypted) {
    props.creator = getText(ctx, info, 'Creator') ?? '';
    props.producer = getText(ctx, info, 'Producer') ?? '';
    props.created = parsePdfDate(getText(ctx, info, 'CreationDate')) ?? null;
    props.modified = parsePdfDate(getText(ctx, info, 'ModDate')) ?? null;
  }
  if (xmp) {
    const part = /pdfaid:part(?:>|=")(\d)/.exec(xmp)?.[1];
    const conf = /pdfaid:conformance(?:>|=")([A-Za-z])/.exec(xmp)?.[1];
    if (part) props.pdfa = `PDF/A-${part}${conf ? conf.toLowerCase() : ''}`;
  }

  // Encryption permissions (/P bits, ISO 32000 table 22).
  const enc = lookup(ctx, ctx.trailerInfo.Encrypt);
  if (enc instanceof PDFDict) {
    props.encrypted = true;
    const p = (getNumber(ctx, enc, 'P') ?? -1) | 0;
    props.permissions = {
      print: !!(p & 4),
      modify: !!(p & 8),
      copy: !!(p & 16),
      annotate: !!(p & 32),
      fillForms: !!(p & 256),
      highQualityPrint: !!(p & 2048),
    };
  }

  const pages = doc.getPages();
  props.pageCount = pages.length;
  // Cluster near-identical sizes (scans vary by a few points from page to page).
  const sizes: { w: number; h: number; count: number; name: string | null }[] = [];
  for (const page of pages) {
    const box = page.getCropBox();
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const [w, h] = rot % 180 === 0 ? [box.width, box.height] : [box.height, box.width];
    const tol = Math.max(6, Math.max(w, h) * 0.015);
    const c = sizes.find((x) => Math.abs(x.w - w) <= tol && Math.abs(x.h - h) <= tol);
    if (c) c.count++;
    else sizes.push({ w, h, count: 1, name: paperName(w, h) });
  }
  props.pageSizes = sizes.sort((a, b) => b.count - a.count);

  const mark = getDict(ctx, doc.catalog, 'MarkInfo');
  props.tagged = !!mark && String(lookup(ctx, mark.get(PDFName.of('Marked')))) === 'true';

  const acro = getDict(ctx, doc.catalog, 'AcroForm');
  if (acro) props.formFields = countFields(doc, getArray(ctx, acro, 'Fields'), 0);

  const names = getDict(ctx, doc.catalog, 'Names');
  const ef = names && getDict(ctx, names, 'EmbeddedFiles');
  if (ef) collectNameTree(doc, ef, props.attachments, 0);

  // Fonts used by the pages (first 200 pages are plenty for a summary).
  const fonts = new Map<string, { name: string; type: string; embedded: boolean }>();
  for (const page of pages.slice(0, 200)) {
    const res = getDict(ctx, page.node, 'Resources') ?? inheritedResources(doc, page.node);
    const fd = res && getDict(ctx, res, 'Font');
    if (!fd) continue;
    for (const key of fd.keys()) {
      const f = lookup(ctx, fd.get(key));
      if (!(f instanceof PDFDict)) continue;
      const base = (getName(ctx, f, 'BaseFont') ?? key.decodeText()).replace(/^[A-Z]{6}\+/, '');
      const type = getName(ctx, f, 'Subtype') ?? '';
      let desc = getDict(ctx, f, 'FontDescriptor');
      if (!desc && type === 'Type0') {
        const desc0 = lookup(ctx, getArray(ctx, f, 'DescendantFonts')?.get(0));
        if (desc0 instanceof PDFDict) desc = getDict(ctx, desc0, 'FontDescriptor');
      }
      const embedded = !!desc && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => desc!.get(PDFName.of(k)));
      if (type === 'Type3') continue;
      if (!fonts.has(base)) fonts.set(base, { name: base, type, embedded });
    }
  }
  props.fonts = [...fonts.values()].sort((a, b) => a.name.localeCompare(b.name));
  return props;
}

function inheritedResources(doc: PDFDocument, node: PDFDict): PDFDict | undefined {
  let cur: PDFDict | undefined = node;
  for (let i = 0; cur && i < 30; i++) {
    const r = getDict(doc.context, cur, 'Resources');
    if (r) return r;
    const parent = lookup(doc.context, cur.get(PDFName.of('Parent')));
    cur = parent instanceof PDFDict ? parent : undefined;
  }
  return undefined;
}

function countFields(doc: PDFDocument, fields: PDFArray | undefined, depth: number): number {
  if (!fields || depth > 20) return 0;
  let n = 0;
  for (let i = 0; i < fields.size(); i++) {
    const f = lookup(doc.context, fields.get(i));
    if (!(f instanceof PDFDict)) continue;
    const kids = getArray(doc.context, f, 'Kids');
    const kidFields = kids ? kids.asArray().filter((k) => {
      const kd = lookup(doc.context, k);
      return kd instanceof PDFDict && kd.get(PDFName.of('T'));
    }) : [];
    n += kidFields.length ? countFields(doc, doc.context.obj(kidFields) as PDFArray, depth + 1) : 1;
  }
  return n;
}

function collectNameTree(doc: PDFDocument, node: PDFDict, out: string[], depth: number) {
  if (depth > 20 || out.length > 200) return;
  const ctx = doc.context;
  const names = getArray(ctx, node, 'Names');
  if (names) {
    for (let i = 0; i + 1 < names.size(); i += 2) {
      const k = lookup(ctx, names.get(i));
      const spec = lookup(ctx, names.get(i + 1));
      let label = k instanceof PDFString || k instanceof PDFHexString ? k.decodeText() : '';
      if (spec instanceof PDFDict) label = getText(ctx, spec, 'UF') ?? getText(ctx, spec, 'F') ?? label;
      out.push(label);
    }
  }
  const kids = getArray(ctx, node, 'Kids');
  if (kids) for (const k of kids.asArray()) {
    const kd = lookup(ctx, k);
    if (kd instanceof PDFDict) collectNameTree(doc, kd, out, depth + 1);
  }
}

export { PDFNumber, PDFRef, numbers };
