import { readFileSync } from 'fs';
import { loadPfx, WrongPasswordError } from '../src/sign/pfx';
function assert(c: any, m: string) { if (!c) { console.error('FAIL', m); process.exit(1); } else console.log('ok', m); }
const logs: string[] = [];
for (const f of ['modern', 'legacy', 'pbmac1']) {
  const c = loadPfx(readFileSync(`test/certs/${f}.pfx`), 'senha123', (s) => logs.push(`${f}: ${s}`));
  assert(c.name === 'FULANO DE TAL' && c.chain.length === 2 && c.chain[0].verify(c.chain[1].publicKey), `${f}.pfx loads`);
  let wrong = false;
  try { loadPfx(readFileSync(`test/certs/${f}.pfx`), 'errada'); } catch (e) { wrong = e instanceof WrongPasswordError; }
  assert(wrong, `${f}.pfx: wrong password reported as such`);
}
console.log(logs.join('\n'));
console.log('ALL PFX TESTS PASSED');
