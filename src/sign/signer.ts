// PAdES signing: adds a signature field (visible or not) through an incremental update, then fills the
// /Contents placeholder with a CAdES detached CMS over the /ByteRange.
import { createHash } from 'crypto';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, StandardFonts } from 'pdf-lib';
import { ChangeTracker, writeIncremental } from '../pdf/incremental';
import { FontCache, textOps, winAnsiSafe } from '../pdf/appearance';
import { fmt, getArray, getDict, getText, lookup, pdfDate, pdfText } from '../pdf/util';
import { buildCms, ICP_BRASIL_POLICIES, SignaturePolicy } from './cms';
import { Credentials, maskCpf } from './pfx';

export type PolicyChoice = 'auto' | 'icp-brasil-ad-rb' | 'icp-brasil-ad-rt' | 'none';

export interface SignOptions {
  visible: boolean;
  page: number;
  rect: [number, number, number, number];
  reason?: string;
  location?: string;
  /** Base64 PNG/JPEG drawn inside the appearance (handwritten signature). */
  image?: string | null;
  policy?: PolicyChoice;
  tsaUrl?: string | null;
  locale?: 'pt' | 'en';
  date?: Date;
}

const BYTE_RANGE_PLACEHOLDER = '0 9999999999 9999999999 9999999999';

export function resolvePolicy(choice: PolicyChoice | undefined, creds: Credentials, tsaUrl?: string | null): SignaturePolicy | null {
  const c = choice ?? 'auto';
  if (c === 'none') return null;
  if (c === 'icp-brasil-ad-rt') return ICP_BRASIL_POLICIES['AD-RT'];
  if (c === 'icp-brasil-ad-rb') return ICP_BRASIL_POLICIES['AD-RB'];
  // auto: ICP-Brasil certificates get AD-RB (AD-RT needs an ICP-Brasil accredited TSA, so only on request).
  void tsaUrl;
  return creds.icpBrasil ? ICP_BRASIL_POLICIES['AD-RB'] : null;
}

export async function signPdf(original: Uint8Array, creds: Credentials, o: SignOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original, { updateMetadata: false });
  const ctx = doc.context;
  const tracker = new ChangeTracker(doc, original);
  const pages = doc.getPages();
  const page = pages[Math.min(Math.max(0, o.page), pages.length - 1)];
  const date = o.date ?? new Date();
  const policy = resolvePolicy(o.policy, creds, o.tsaUrl);

  const certBytes = creds.chain.reduce((n, c) => n + c.raw.length, 0);
  const contentsLen = 8192 + certBytes + (o.tsaUrl ? 16384 : 0);

  const sigDict = ctx.obj({
    Type: 'Sig',
    Filter: 'Adobe.PPKLite',
    SubFilter: 'ETSI.CAdES.detached',
    ByteRange: [0, 9999999999, 9999999999, 9999999999],
    Contents: PDFHexString.of('0'.repeat(contentsLen * 2)),
    M: pdfText(pdfDate(date)),
    Name: pdfText(creds.name),
    Prop_Build: { App: { Name: 'Inkseal' } },
  }) as PDFDict;
  if (o.reason) sigDict.set(PDFName.of('Reason'), pdfText(o.reason));
  if (o.location) sigDict.set(PDFName.of('Location'), pdfText(o.location));
  const sigRef = ctx.register(sigDict);

  // AcroForm and field name
  const catalogRef = ctx.trailerInfo.Root as PDFRef;
  const catalog = ctx.lookup(catalogRef, PDFDict);
  let acroRaw = catalog.get(PDFName.of('AcroForm'));
  let acro: PDFDict;
  if (acroRaw instanceof PDFRef) {
    acro = ctx.lookup(acroRaw, PDFDict);
    tracker.touch(acroRaw);
  } else if (acroRaw instanceof PDFDict) {
    acro = acroRaw;
    tracker.touch(catalogRef);
  } else {
    acro = ctx.obj({ Fields: [] }) as PDFDict;
    acroRaw = ctx.register(acro);
    catalog.set(PDFName.of('AcroForm'), acroRaw);
    tracker.touch(catalogRef);
  }
  const fieldsRaw = acro.get(PDFName.of('Fields'));
  let fields = lookup(ctx, fieldsRaw) as PDFArray | undefined;
  if (!(fields instanceof PDFArray)) {
    fields = ctx.obj([]) as PDFArray;
    acro.set(PDFName.of('Fields'), fields);
  } else if (fieldsRaw instanceof PDFRef) {
    tracker.touch(fieldsRaw);
  }
  const names = new Set<string>();
  for (let i = 0; i < fields.size(); i++) {
    const f = lookup(ctx, fields.get(i));
    if (f instanceof PDFDict) names.add(getText(ctx, f, 'T') ?? '');
  }
  let n = 1;
  while (names.has(`Assinatura${n}`)) n++;
  const fieldName = `Assinatura${n}`;
  acro.set(PDFName.of('SigFlags'), PDFNumber.of(3));

  // Widget + appearance
  const rect = o.visible ? o.rect : ([0, 0, 0, 0] as [number, number, number, number]);
  const apRef = await signatureAppearance(doc, creds, o, rect, date);
  const widget = ctx.obj({
    Type: 'Annot',
    Subtype: 'Widget',
    FT: 'Sig',
    T: pdfText(fieldName),
    V: sigRef,
    F: 132,
    Rect: rect.map((v) => +fmt(v)),
    P: page.ref,
    AP: { N: apRef },
  }) as PDFDict;
  const widgetRef = ctx.register(widget);
  fields.push(widgetRef);

  const annotsRaw = page.node.get(PDFName.of('Annots'));
  const annots = getArray(ctx, page.node, 'Annots');
  if (annots && annotsRaw instanceof PDFRef) {
    annots.push(widgetRef);
    tracker.touch(annotsRaw);
  } else {
    const arr = annots ? annots : (ctx.obj([]) as PDFArray);
    if (annots) arr.push(widgetRef);
    else arr.push(widgetRef);
    page.node.set(PDFName.of('Annots'), arr);
    tracker.touch(page.ref);
  }
  void policy;

  const { bytes, offsets } = writeIncremental(original, tracker);
  const out = Buffer.from(bytes);

  // Locate placeholders inside the signature dictionary.
  const sigOff = offsets.get(sigRef.tag)!;
  const brPos = out.indexOf(BYTE_RANGE_PLACEHOLDER, sigOff, 'latin1');
  const contentsPos = out.indexOf('<' + '0'.repeat(64), sigOff, 'latin1');
  if (brPos < 0 || contentsPos < 0) throw new Error('Signature placeholders not found');
  const contentsEnd = contentsPos + contentsLen * 2 + 2;
  const byteRange = [0, contentsPos, contentsEnd, out.length - contentsEnd];
  const brText = byteRange.join(' ').padEnd(BYTE_RANGE_PLACEHOLDER.length, ' ');
  if (brText.length > BYTE_RANGE_PLACEHOLDER.length) throw new Error('ByteRange too large');
  out.write(brText, brPos, 'latin1');

  const digest = createHash('sha256').update(out.subarray(0, contentsPos)).update(out.subarray(contentsEnd)).digest();
  const cms = await buildCms({ digest, key: creds.key, chain: creds.chain, policy: resolvePolicy(o.policy, creds, o.tsaUrl), tsaUrl: o.tsaUrl });
  if (cms.length > contentsLen) throw new Error(`Assinatura (${cms.length} bytes) maior que o espaço reservado (${contentsLen}).`);
  out.write(cms.toString('hex').toUpperCase(), contentsPos + 1, 'latin1');
  return new Uint8Array(out);
}

async function signatureAppearance(
  doc: PDFDocument,
  creds: Credentials,
  o: SignOptions,
  rect: [number, number, number, number],
  date: Date,
): Promise<PDFRef> {
  const ctx = doc.context;
  const w = Math.max(0, rect[2] - rect[0]);
  const h = Math.max(0, rect[3] - rect[1]);
  if (!o.visible || w < 1 || h < 1) {
    return ctx.register(ctx.flateStream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 0, 0], Resources: ctx.obj({}) as PDFDict }));
  }
  const fonts = new FontCache(doc);
  const regular = await fonts.get(StandardFonts.Helvetica);
  const bold = await fonts.get(StandardFonts.HelveticaBold);
  const resources: Record<string, any> = { Font: { F1: regular.ref, F2: bold.ref } };
  const ops: string[] = [];

  let tx = 4, ty = 4, tw = w - 8, th = h - 8;
  if (o.image) {
    const bytes = Buffer.from(o.image, 'base64');
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    const img = isJpeg ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
    await img.embed();
    resources.XObject = { Im0: img.ref };
    const aspect = img.width / img.height;
    let ix: number, iy: number, iw: number, ih: number;
    if (w / h >= 2) {
      // image on the left
      const boxW = w * 0.42 - 6, boxH = h - 8;
      iw = Math.min(boxW, boxH * aspect);
      ih = iw / aspect;
      ix = 4 + (boxW - iw) / 2;
      iy = (h - ih) / 2;
      tx = w * 0.42 + 2;
      tw = w - tx - 4;
    } else {
      const boxW = w - 8, boxH = h * 0.5 - 4;
      ih = Math.min(boxH, boxW / aspect);
      iw = ih * aspect;
      ix = (w - iw) / 2;
      iy = h - 4 - ih;
      th = h * 0.5 - 6;
    }
    ops.push(`q ${fmt(iw)} 0 0 ${fmt(ih)} ${fmt(ix)} ${fmt(iy)} cm /Im0 Do Q`);
  }

  const pt = (o.locale ?? 'pt') === 'pt';
  const dateStr = formatDate(date, pt);
  const lines: { text: string; bold: boolean; scale: number }[] = [
    { text: pt ? 'Assinado digitalmente por' : 'Digitally signed by', bold: false, scale: 0.85 },
    { text: creds.name, bold: true, scale: 1.15 },
  ];
  if (creds.cpf) lines.push({ text: `CPF: ${maskCpf(creds.cpf)}`, bold: false, scale: 0.85 });
  lines.push({ text: `${pt ? 'Data' : 'Date'}: ${dateStr}`, bold: false, scale: 0.85 });
  if (o.reason) lines.push({ text: `${pt ? 'Motivo' : 'Reason'}: ${o.reason}`, bold: false, scale: 0.85 });
  if (o.location) lines.push({ text: `${pt ? 'Local' : 'Location'}: ${o.location}`, bold: false, scale: 0.85 });
  if (creds.icpBrasil) lines.push({ text: pt ? 'Verifique em validar.iti.gov.br' : 'Verify at validar.iti.gov.br', bold: false, scale: 0.75 });

  // Largest font size that fits the text box.
  const fit = (size: number) => {
    const totalH = lines.reduce((s, l) => s + size * l.scale * 1.18, 0);
    const maxW = Math.max(...lines.map((l) => (l.bold ? bold : regular).widthOfTextAtSize(winAnsiSafe(l.bold ? bold : regular, l.text), size * l.scale)));
    return totalH <= th && maxW <= tw;
  };
  let size = 14;
  while (size > 3 && !fit(size)) size -= 0.25;

  const totalH = lines.reduce((s, l) => s + size * l.scale * 1.18, 0);
  let y = ty + th - (th - totalH) / 2;
  ops.push('0.1 0.1 0.1 rg');
  for (const l of lines) {
    const fs = size * l.scale;
    y -= fs * 1.18;
    ops.push(textOps(l.bold ? bold : regular, l.bold ? 'F2' : 'F1', fs, tx, y + fs * 0.25, l.text));
  }
  // Thin accent bar on the left edge of the text block.
  ops.push('0.11 0.42 0.85 rg', `${fmt(tx - 3)} ${fmt(ty + (th - totalH) / 2)} 1.2 ${fmt(totalH)} re f`);
  await fonts.flush();

  return ctx.register(ctx.flateStream(ops.join('\n'), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, w, h], Resources: ctx.obj(resources) as PDFDict }));
}

function formatDate(d: Date, pt: boolean): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const tz = `${off >= 0 ? '+' : '-'}${p(Math.trunc(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
  const day = pt ? `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}` : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return `${day} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${tz}`;
}

export { getDict };
