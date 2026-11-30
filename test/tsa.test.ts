import { readFileSync, writeFileSync } from 'fs';
import { PDFDocument } from 'pdf-lib';
import { loadPfx } from '../src/sign/pfx';
import { signPdf } from '../src/sign/signer';
import { listSignatures } from '../src/sign/verify';
(async () => {
  const creds = loadPfx(readFileSync('test/certs/modern.pfx'), 'senha123');
  const base = readFileSync('test/out/base.pdf');
  const s = await signPdf(base, creds, { visible: true, page: 0, rect: [72, 600, 300, 660], tsaUrl: process.argv[2] });
  writeFileSync('test/out/signed-tsa.pdf', s);
  const sig = listSignatures(await PDFDocument.load(s), s)[0];
  console.log(JSON.stringify({ intact: sig.intact, timestamped: sig.timestamped, signedAt: sig.signedAt, error: sig.error }));
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
