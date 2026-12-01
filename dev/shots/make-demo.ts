// Builds the sample data used by the marketplace screenshots (dev/shots/capture.mjs):
//   data/demo.js    the LLaMA paper (CC BY 4.0) with document properties filled in
//   data/signed.js  the same paper plus a review page, signed with a fictitious demo certificate
// Run: node dev/shots/out/make-demo.js
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { PDFDocument } from 'pdf-lib';
import { analyze } from '../../src/pdf/analyze';
import { importAnnotations } from '../../src/pdf/importer';
import { saveAnnotations } from '../../src/pdf/writer';
import { identityLayout } from '../../src/shared/model';
import { loadPfx } from '../../src/sign/pfx';
import { signPdf } from '../../src/sign/signer';

const dir = 'dev/shots';
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

async function harnessData(bytes: Uint8Array, extra: Record<string, unknown>) {
  const st = await analyze(bytes);
  return { pdf: b64(st.display), annotations: st.annotations, metadata: st.metadata, info: st.info, ...extra };
}

(async () => {
  mkdirSync(`${dir}/data`, { recursive: true });
  const paper = new Uint8Array(readFileSync(`${dir}/samples/llama.pdf`));
  const review = new Uint8Array(readFileSync(`${dir}/samples/review.pdf`));
  const signature = b64(readFileSync(`${dir}/samples/alex-signature.png`));

  const imp = await importAnnotations(await PDFDocument.load(paper));
  const metadata = {
    title: 'LLaMA: Open and Efficient Foundation Language Models',
    author: 'Hugo Touvron, Thibaut Lavril, Gautier Izacard, et al. (Meta AI)',
    subject: 'arXiv:2302.13971 — licensed CC BY 4.0',
    keywords: 'large language models, foundation models, open models',
  };
  const demo = (await saveAnnotations(paper, imp.managed, [], { current: metadata, original: { title: '', author: '', subject: '', keywords: '' } })).bytes;
  writeFileSync(`${dir}/data/demo.pdf`, demo);

  // Paper + review page, then a visible signature in the review page's signature box.
  const pages = (await PDFDocument.load(demo)).getPageCount();
  const merged = (
    await saveAnnotations(demo, (await importAnnotations(await PDFDocument.load(demo))).managed, [], undefined, {
      pages: [...identityLayout(pages), { src: 'review', index: 0, rotate: 0 }],
      sources: new Map([['review', review]]),
    })
  ).bytes;
  const creds = loadPfx(readFileSync(`${dir}/certs/alex-morgan.pfx`), 'demo');
  const signed = await signPdf(merged, creds, {
    visible: true,
    page: pages,
    rect: [319, 84, 541, 176],
    reason: 'Review approved',
    location: 'Reading group',
    image: signature,
    policy: 'none',
    locale: 'en',
  });
  writeFileSync(`${dir}/data/signed.pdf`, signed);

  const common = { review: b64(review), signature };
  writeFileSync(`${dir}/data/demo.js`, `window.HARNESS = ${JSON.stringify(await harnessData(demo, common))};`);
  writeFileSync(`${dir}/data/signed.js`, `window.HARNESS = ${JSON.stringify(await harnessData(signed, common))};`);
  console.log('demo pages', pages, 'signed bytes', signed.length);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
