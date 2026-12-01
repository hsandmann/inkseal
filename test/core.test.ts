import { PDFDocument, StandardFonts } from 'pdf-lib';
import { mkdirSync, writeFileSync } from 'fs';
import { importAnnotations, displayCopy } from '../src/pdf/importer';
import { saveAnnotations } from '../src/pdf/writer';
import type { Annotation } from '../src/shared/model';
import { computeRect } from '../src/shared/geometry';

const out = process.argv[2] || 'test/out';
mkdirSync(out, { recursive: true });
function assert(c: any, m: string) { if (!c) { console.error('FAIL', m); process.exit(1); } else console.log('ok', m); }

// 1x1 red PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP4z8DwnwEIGP4zMDCAMQBa0wX7Kx5i1gAAAABJRU5ErkJggg==';

async function main() {
  const src = await PDFDocument.create();
  const font = await src.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) {
    const p = src.addPage([595, 842]);
    p.drawText(`Página ${i + 1} — texto de exemplo para revisão`, { x: 72, y: 760, size: 14, font });
  }
  const base = await src.save({ useObjectStreams: process.env.CLASSIC ? false : true });
  writeFileSync(`${out}/base.pdf`, base);

  const now = new Date().toISOString();
  const common = { color: [1, 0.85, 0.2] as [number, number, number], opacity: 1, author: 'Tester', date: now, contents: '', replies: [], statuses: [] };
  const anns: Annotation[] = [
    { ...common, id: 'h1', page: 0, type: 'highlight', rect: [0, 0, 0, 0], quads: [72, 776, 300, 776, 72, 756, 300, 756], contents: 'Revisar esta frase', opacity: 0.6 } as any,
    { ...common, id: 'n1', page: 0, type: 'note', rect: [400, 700, 420, 720], contents: 'Nota com acentuação: ção', replies: [{ id: 'r1', author: 'Ana', date: now, contents: 'Concordo' }], statuses: [{ id: 's1', state: 'Accepted', author: 'Ana', date: now }] } as any,
    { ...common, id: 'i1', page: 1, type: 'ink', color: [0, 0, 1], rect: [0, 0, 0, 0], paths: [[100, 500, 120, 520, 140, 510, 160, 540]], width: 2 } as any,
    { ...common, id: 'f1', page: 1, type: 'freetext', color: [0.8, 0, 0], rect: [100, 300, 300, 360], text: 'Caixa de texto com quebra automática de linha', fontSize: 12, fill: [1, 1, 0.9], border: true } as any,
    { ...common, id: 'l1', page: 1, type: 'line', color: [1, 0, 0], rect: [0, 0, 0, 0], points: [300, 200, 400, 250], width: 2, arrowStart: false, arrowEnd: true } as any,
    { ...common, id: 'q1', page: 1, type: 'square', color: [0, 0.6, 0], rect: [350, 600, 450, 680], width: 2, fill: null } as any,
    { ...common, id: 'c1', page: 1, type: 'circle', color: [0.5, 0, 0.5], rect: [460, 600, 560, 680], width: 1.5, fill: [0.9, 0.9, 1] } as any,
    { ...common, id: 'img1', page: 0, type: 'image', rect: [72, 400, 172, 450], data: PNG, mime: 'image/png', signature: true } as any,
  ];
  anns.forEach((a) => (a.rect = computeRect(a)));

  let doc = await PDFDocument.load(base);
  let imp = await importAnnotations(doc);
  assert(imp.annotations.length === 0, 'base has no annotations');

  const s1 = await saveAnnotations(base, imp.managed, anns);
  assert(s1.changed && s1.bytes.length > base.length, 'first save appended an update');
  assert(Buffer.from(s1.bytes.subarray(0, base.length)).equals(Buffer.from(base)), 'original bytes preserved (incremental)');
  writeFileSync(`${out}/annotated.pdf`, s1.bytes);

  doc = await PDFDocument.load(s1.bytes);
  imp = await importAnnotations(doc);
  assert(imp.annotations.length === anns.length, `re-import finds ${anns.length} annotations (got ${imp.annotations.length})`);
  const n1 = imp.annotations.find((a) => a.id === 'n1')!;
  assert(n1.replies.length === 1 && n1.replies[0].contents === 'Concordo', 'reply round-trips');
  assert(n1.statuses[0]?.state === 'Accepted', 'status round-trips');
  assert(n1.contents === 'Nota com acentuação: ção', 'unicode contents round-trip');
  const img = imp.annotations.find((a) => a.id === 'img1') as any;
  assert(img && img.type === 'image' && img.signature, 'image stamp re-imported as signature image');
  const f1 = imp.annotations.find((a) => a.id === 'f1') as any;
  assert(f1.text.startsWith('Caixa') && f1.fontSize === 12 && f1.border && f1.fill, 'freetext round-trips');

  // no-op save keeps bytes
  const s2 = await saveAnnotations(s1.bytes, imp.managed, imp.annotations);
  assert(!s2.changed, 'unchanged model -> no new revision');

  // edit: delete ink, change highlight comment, add reply
  const edited = imp.annotations
    .filter((a) => a.id !== 'i1')
    .map((a) => (a.id === 'h1' ? { ...a, contents: 'Comentário alterado' } : a))
    .map((a) => (a.id === 'n1' ? { ...a, replies: [...a.replies, { id: 'r2', author: 'Bob', date: now, contents: 'Feito' }] } : a));
  const s3 = await saveAnnotations(s1.bytes, imp.managed, edited);
  writeFileSync(`${out}/edited.pdf`, s3.bytes);
  doc = await PDFDocument.load(s3.bytes);
  imp = await importAnnotations(doc);
  assert(imp.annotations.length === anns.length - 1, 'deleted annotation is gone');
  assert(imp.annotations.find((a) => a.id === 'h1')!.contents === 'Comentário alterado', 'edited contents saved');
  assert(imp.annotations.find((a) => a.id === 'n1')!.replies.length === 2, 'new reply saved');

  const disp = await displayCopy(s3.bytes, imp.managed);
  const dd = await PDFDocument.load(disp);
  const remaining = dd.getPages().map((p) => (p.node.Annots()?.size() ?? 0));
  assert(remaining.every((n) => n === 0), 'display copy hides managed annotations');
  console.log('ALL CORE TESTS PASSED');
}
main().catch((e) => { console.error(e); process.exit(1); });
