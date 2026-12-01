import { readFileSync, readdirSync } from 'fs';
import { PDFDocument } from 'pdf-lib';
import { analyze } from '../src/pdf/analyze';
import { saveAnnotations } from '../src/pdf/writer';
import { listSignatures } from '../src/sign/verify';
function assert(c: any, m: string) { if (!c) { console.error('FAIL', m); process.exit(1); } else console.log('ok', m); }
(async () => {
  for (const f of ['test/out/base.pdf', 'test/out/classic/base.pdf', 'test/out/signed2.pdf']) {
    const bytes = new Uint8Array(readFileSync(f));
    const st = await analyze(bytes);
    const meta = { title: 'Contrato de Prestação de Serviços', author: 'Humberto', subject: 'Revisão jurídica', keywords: 'contrato, revisão' };
    const r = await saveAnnotations(bytes, st.managed, st.annotations, { current: meta, original: st.metadata });
    assert(r.changed && Buffer.from(r.bytes.subarray(0, bytes.length)).equals(Buffer.from(bytes)), `${f}: metadata saved incrementally`);
    const st2 = await analyze(r.bytes);
    assert(JSON.stringify(st2.metadata) === JSON.stringify(meta), `${f}: metadata round-trips (${st2.metadata.title})`);
    assert(st2.info.properties!.revisions === st.info.properties!.revisions + 1, `${f}: revision count ${st.info.properties!.revisions} -> ${st2.info.properties!.revisions}`);
    const same = await saveAnnotations(r.bytes, st2.managed, st2.annotations, { current: meta, original: st2.metadata });
    assert(!same.changed, `${f}: unchanged metadata -> no new revision`);
    if (f.includes('signed')) {
      const sigs = listSignatures(await PDFDocument.load(r.bytes), r.bytes);
      assert(sigs.length === 2 && sigs.every((s) => s.intact), `${f}: signatures stay intact after metadata edit`);
    }
  }
  // Real-world PDFs (read-only)
  const dir = process.argv[2];
  if (dir) {
    for (const name of readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.pdf')).slice(0, 8)) {
      const st = await analyze(new Uint8Array(readFileSync(`${dir}/${name}`)));
      const p = st.info.properties!;
      console.log(`  ${name.slice(0, 40).padEnd(40)} v${p.pdfVersion} ${p.pageCount}p ${p.pageSizes.map((s) => s.name ?? `${Math.round(s.w)}x${Math.round(s.h)}`).join('/')} rev=${p.revisions} fonts=${p.fonts.length} enc=${p.encrypted} title="${st.metadata.title.slice(0, 30)}" producer="${p.producer.slice(0, 25)}"`);
    }
  }
  console.log('ALL INFO TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
