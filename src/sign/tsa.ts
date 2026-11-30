// RFC 3161 time-stamp client (signature-time-stamp for PAdES B-T).
import { randomBytes } from 'crypto';
import { OID, Tag, bool, int, nul, octets, oid, parse, seq } from './der';

export async function requestTimestamp(url: string, sha256: Buffer): Promise<Buffer> {
  const nonce = randomBytes(8);
  nonce[0] &= 0x7f;
  const req = seq(int(1), seq(seq(oid(OID.sha256), nul()), octets(sha256)), int(nonce), bool(true));
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/timestamp-query', Accept: 'application/timestamp-reply' },
    body: new Uint8Array(req),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Servidor de carimbo do tempo respondeu ${res.status}`);
  const body = Buffer.from(await res.arrayBuffer());
  const resp = parse(body);
  const kids = resp.children();
  const statusInfo = kids[0];
  const status = statusInfo.child(0).content.readUIntBE(0, statusInfo.child(0).content.length);
  if (status !== 0 && status !== 1) throw new Error(`Carimbo do tempo recusado (status ${status})`);
  const token = kids[1];
  if (!token || token.tag !== Tag.SEQUENCE) throw new Error('Resposta do carimbo do tempo sem token');
  return Buffer.from(token.raw);
}

/** genTime of a TimeStampToken (ContentInfo with SignedData whose eContent is TSTInfo). */
export function timestampTime(token: Buffer): Date | null {
  try {
    const signedData = parse(token).child(1).child(0);
    const encap = signedData.children()[2];
    const eContent = encap.child(1).child(0); // [0] EXPLICIT OCTET STRING
    const tst = parse(Buffer.from(eContent.content));
    const genTime = tst.children().find((n) => n.tag === Tag.GEN_TIME);
    return genTime ? genTime.time() : null;
  } catch {
    return null;
  }
}
