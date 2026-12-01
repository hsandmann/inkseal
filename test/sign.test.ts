import { readFileSync, writeFileSync } from 'fs';
import { PDFDocument } from 'pdf-lib';
import { loadPfx, WrongPasswordError } from '../src/sign/pfx';
import { signPdf } from '../src/sign/signer';
import { listSignatures } from '../src/sign/verify';
import { ICP_BRASIL_POLICIES } from '../src/sign/cms';
import { parse } from '../src/sign/der';
import { importAnnotations } from '../src/pdf/importer';
import { saveAnnotations } from '../src/pdf/writer';

function assert(c: any, m: string) { if (!c) { console.error('FAIL', m); process.exit(1); } else console.log('ok', m); }
const out = 'test/out';
const PNG = readFileSync('test/certs/sig.png').toString('base64');

async function main() {
  // Policy hashes must equal each policy file's own signPolicyHash field.
  for (const [k, f] of [['AD-RB', 'PA_PAdES_AD_RB_v1_3.der'], ['AD-RT', 'PA_PAdES_AD_RT_v1_3.der']] as const) {
    const kids = parse(readFileSync(`test/fixtures/${f}`)).children();
    const policyOid = kids[1].child(0).oid();
    const embedded = Buffer.from(kids[2].content);
    const pol = ICP_BRASIL_POLICIES[k];
    assert(policyOid === pol.oid && embedded.equals(pol.hash), `${k}: OID and hash match the policy file's signPolicyHash`);
  }
  for (const f of ['modern.pfx', 'legacy.pfx']) {
    const c = loadPfx(readFileSync(`test/certs/${f}`), 'senha123');
    assert(c.name === 'FULANO DE TAL' && c.cpf === '12345678909' && c.icpBrasil && c.chain.length === 2, `${f}: loads name/CPF/chain`);
    assert(c.chain[0].verify(c.chain[1].publicKey), `${f}: certificate DER preserved (issuer signature verifies)`);
  }
  try { loadPfx(readFileSync('test/certs/modern.pfx'), 'errada'); assert(false, 'wrong password rejected'); }
  catch (e) { assert(e instanceof WrongPasswordError, 'wrong password rejected'); }

  const creds = loadPfx(readFileSync('test/certs/modern.pfx'), 'senha123');
  const base = readFileSync(`${out}/annotated.pdf`);
  const s1 = await signPdf(base, creds, { visible: true, page: 0, rect: [300, 60, 540, 140], reason: 'Aprovação do contrato', location: 'São Paulo', image: PNG });
  writeFileSync(`${out}/signed1.pdf`, s1);
  let sigs = listSignatures(await PDFDocument.load(s1), s1);
  assert(sigs.length === 1 && sigs[0].intact && sigs[0].coversWholeFile, `first signature intact (${sigs[0]?.error ?? ''})`);
  assert(sigs[0].signer === 'FULANO DE TAL' && sigs[0].page === 0, 'signature info');

  const s2 = await signPdf(s1, creds, { visible: false, page: 1, rect: [0, 0, 0, 0] });
  writeFileSync(`${out}/signed2.pdf`, s2);
  sigs = listSignatures(await PDFDocument.load(s2), s2);
  assert(sigs.length === 2 && sigs.every((s) => s.intact), 'second signature keeps the first intact');
  assert(!sigs[0].coversWholeFile && sigs[1].coversWholeFile, 'coverage flags');

  // annotate after signing
  const doc = await PDFDocument.load(s2);
  const imp = await importAnnotations(doc);
  const now = new Date().toISOString();
  const extra = [...imp.annotations, { id: 'post', page: 1, type: 'note', rect: [50, 50, 70, 70], color: [1, 0.8, 0], opacity: 1, author: 'X', date: now, contents: 'Depois da assinatura', replies: [], statuses: [] } as any];
  const s3 = (await saveAnnotations(s2, imp.managed, extra)).bytes;
  writeFileSync(`${out}/signed-annotated.pdf`, s3);
  sigs = listSignatures(await PDFDocument.load(s3), s3);
  assert(sigs.length === 2 && sigs.every((s) => s.intact && !s.coversWholeFile), 'annotating after signing keeps signatures intact');

  // tamper
  const t = Buffer.from(s1); const i = t.indexOf('Revisar esta frase'); assert(i > 0, 'tamper target found'); t[i] = 0x72;
  sigs = listSignatures(await PDFDocument.load(t), t);
  assert(sigs.length === 1 && !sigs[0].intact, 'tampering is detected');
  console.log('ALL SIGN TESTS PASSED');
}
main().catch((e) => { console.error(e); process.exit(1); });
