import { readFileSync, writeFileSync } from 'fs';
import { analyze } from '../src/pdf/analyze';
(async () => {
  const f = process.argv[2];
  const st = await analyze(new Uint8Array(readFileSync(f)));
  const extra = process.argv[3] ? Buffer.from(readFileSync(process.argv[3])).toString('base64') : null;
  writeFileSync('dev/harness-data.js', `window.HARNESS = ${JSON.stringify({ pdf: Buffer.from(st.display).toString('base64'), extra, annotations: st.annotations, metadata: st.metadata, info: st.info })};`);
  console.log('annotations', st.annotations.length, 'signatures', st.info.signatures.length);
})();
