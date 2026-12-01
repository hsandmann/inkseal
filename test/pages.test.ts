// Page structure edits: insert (PDF and image), reorder, rotate, delete; incremental and signature-safe.
import { readFileSync, writeFileSync } from 'fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { importAnnotations } from '../src/pdf/importer';
import { saveAnnotations } from '../src/pdf/writer';
import { toSourcePdf } from '../src/pdf/pages';
import { identityLayout, type Annotation, type PageSlot } from '../src/shared/model';
import { computeRect } from '../src/shared/geometry';
import { loadPfx } from '../src/sign/pfx';
import { signPdf } from '../src/sign/signer';
import { listSignatures } from '../src/sign/verify';

function assert(c: any, m: string) { if (!c) { console.error('FAIL', m); process.exit(1); } else console.log('ok', m); }
const out = 'test/out';

async function makePdf(label: string, n: number, objectStreams: boolean, size: [number, number] = [595, 842]): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) d.addPage(size).drawText(`${label} ${i + 1}`, { x: 72, y: size[1] - 80, size: 28, font });
  return d.save({ useObjectStreams: objectStreams });
}

async function pageLabels(bytes: Uint8Array): Promise<string[]> {
  const d = await PDFDocument.load(bytes);
  return d.getPages().map((p) => `${Math.round(p.getWidth())}x${Math.round(p.getHeight())}@${p.getRotation().angle}`);
}

async function run(objectStreams: boolean) {
  const tag = objectStreams ? 'xref-stream' : 'classic';
  const base = await makePdf('Base', 3, objectStreams);
  const other = await makePdf('Outro', 2, true, [612, 792]);
  // 2x1 PNG (landscape)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DAwMDAAAAHAgEAqmuAWQAAAABJRU5ErkJggg==', 'base64');
  const img = await toSourcePdf(png, [595, 842]);
  assert(img.pageCount === 1, `${tag}: image becomes a one-page PDF`);
  const imgDoc = await PDFDocument.load(img.pdf);
  const ip = imgDoc.getPage(0);
  assert(Math.round(ip.getWidth()) === 842 && Math.round(ip.getHeight()) === 421, `${tag}: landscape image page is reference-height wide, image aspect`);

  const doc = await PDFDocument.load(base);
  const imp = await importAnnotations(doc);
  const now = new Date().toISOString();
  const note = { id: 'n-moved', page: 0, type: 'note', rect: [100, 700, 120, 720], color: [1, 0.8, 0], opacity: 1, author: 'T', date: now, contents: 'na página Base 1', replies: [], statuses: [] } as Annotation;
  note.rect = computeRect(note);

  // New order: Outro 2, Base 3 (rotated 90), image, Base 1; Base 2 deleted, Outro 1 unused.
  const layout: PageSlot[] = [
    { src: 'o', index: 1, rotate: 0 },
    { src: '', index: 2, rotate: 90 },
    { src: 'i', index: 0, rotate: 0 },
    { src: '', index: 0, rotate: 0 },
  ];
  note.page = 3; // the note was on Base 1, now the 4th page
  const sources = new Map<string, Uint8Array>([['o', other], ['i', img.pdf]]);
  const res = await saveAnnotations(base, imp.managed, [note], undefined, { pages: layout, sources });
  writeFileSync(`${out}/pages-${tag}.pdf`, res.bytes);
  assert(res.changed, `${tag}: layout change produces a revision`);
  assert(Buffer.from(res.bytes.subarray(0, base.length)).equals(Buffer.from(base)), `${tag}: original bytes preserved`);
  const labels = await pageLabels(res.bytes);
  assert(JSON.stringify(labels) === JSON.stringify(['612x792@0', '595x842@90', '842x421@0', '595x842@0']), `${tag}: pages in new order (${labels.join(', ')})`);
  const re = await importAnnotations(await PDFDocument.load(res.bytes));
  assert(re.annotations.length === 1 && re.annotations[0].page === 3, `${tag}: annotation lands on the moved page`);

  // Identity layout behaves like a plain annotation save.
  const same = await saveAnnotations(res.bytes, re.managed, re.annotations, undefined, { pages: identityLayout(4), sources: new Map() });
  assert(!same.changed, `${tag}: identity layout writes nothing`);
}

async function signedDoc() {
  const creds = loadPfx(readFileSync('test/certs/modern.pfx'), 'senha123');
  const base = await makePdf('Assinado', 2, true);
  const signed = await signPdf(base, creds, { visible: false, page: 0, rect: [0, 0, 0, 0] });
  const imp = await importAnnotations(await PDFDocument.load(signed));
  const extra = await makePdf('Anexo', 1, false);
  const res = await saveAnnotations(signed, imp.managed, imp.annotations, undefined, {
    pages: [...identityLayout(2), { src: 'x', index: 0, rotate: 0 }],
    sources: new Map([['x', extra]]),
  });
  writeFileSync(`${out}/pages-signed.pdf`, res.bytes);
  const sigs = listSignatures(await PDFDocument.load(res.bytes), res.bytes);
  assert(sigs.length === 1 && sigs[0].intact && !sigs[0].coversWholeFile, 'signed: signature bytes stay intact after inserting a page');
  assert((await PDFDocument.load(res.bytes)).getPageCount() === 3, 'signed: page appended');
}

(async () => {
  await run(false);
  await run(true);
  await signedDoc();
  console.log('ALL PAGE TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
