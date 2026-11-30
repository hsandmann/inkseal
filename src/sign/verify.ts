// Lists the signatures of a PDF and checks their integrity (digest over /ByteRange + CMS signature).
import { createHash, createPublicKey, verify as cryptoVerify, X509Certificate } from 'crypto';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } from 'pdf-lib';
import type { SignatureInfo } from '../shared/model';
import { OID, Tag, hashName, parse, Node } from './der';
import { describe } from './pfx';
import { timestampTime } from './tsa';
import { getArray, getName, getText, lookup, normRect, numbers, parsePdfDate } from '../pdf/util';

export function listSignatures(doc: PDFDocument, bytes: Uint8Array): SignatureInfo[] {
  const ctx = doc.context;
  const out: SignatureInfo[] = [];
  const pages = doc.getPages();
  const pageOf = (ref: PDFRef | undefined) => (ref ? pages.findIndex((p) => p.ref.tag === ref.tag) : -1);

  const catalog = doc.catalog;
  const acro = lookup(ctx, catalog.get(PDFName.of('AcroForm')));
  if (!(acro instanceof PDFDict)) return out;
  const visit = (fieldRef: unknown, parentName: string, depth: number) => {
    if (depth > 20) return;
    const f = lookup(ctx, fieldRef as any);
    if (!(f instanceof PDFDict)) return;
    const partial = getText(ctx, f, 'T') ?? '';
    const name = parentName && partial ? `${parentName}.${partial}` : partial || parentName;
    const kids = getArray(ctx, f, 'Kids');
    if (kids && !f.get(PDFName.of('V'))) {
      for (let i = 0; i < kids.size(); i++) visit(kids.get(i), name, depth + 1);
      return;
    }
    if (getName(ctx, f, 'FT') !== 'Sig') return;
    const v = lookup(ctx, f.get(PDFName.of('V')));
    if (!(v instanceof PDFDict)) return; // empty signature field
    const pRef = f.get(PDFName.of('P'));
    const rect = normRect(numbers(ctx, getArray(ctx, f, 'Rect')));
    const pageIdx = pRef instanceof PDFRef ? pageOf(pRef) : findWidgetPage(doc, fieldRef);
    out.push(
      verifySignature(v, bytes, {
        field: name,
        page: pageIdx >= 0 ? pageIdx : null,
        rect: rect[2] - rect[0] > 0 ? rect : null,
      }),
    );
  };
  const fields = getArray(ctx, acro, 'Fields');
  if (fields) for (let i = 0; i < fields.size(); i++) visit(fields.get(i), '', 0);
  return out;
}

function findWidgetPage(doc: PDFDocument, ref: unknown): number {
  if (!(ref instanceof PDFRef)) return -1;
  const pages = doc.getPages();
  for (let i = 0; i < pages.length; i++) {
    const annots = getArray(doc.context, pages[i].node, 'Annots');
    if (annots?.asArray().some((a) => a instanceof PDFRef && a.tag === ref.tag)) return i;
  }
  return -1;
}

function verifySignature(
  v: PDFDict,
  bytes: Uint8Array,
  base: { field: string; page: number | null; rect: [number, number, number, number] | null },
): SignatureInfo {
  const ctxless = (k: string) => v.get(PDFName.of(k));
  const subFilter = (ctxless('SubFilter') as PDFName | undefined)?.decodeText?.() ?? '';
  const dictText = (k: string) => {
    const o = ctxless(k);
    return o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : undefined;
  };
  const info: SignatureInfo = {
    ...base,
    signer: dictText('Name') ?? '',
    issuer: '',
    signedAt: parsePdfDate(dictText('M')) ?? null,
    reason: dictText('Reason'),
    location: dictText('Location'),
    subFilter,
    intact: false,
    coversWholeFile: false,
    timestamped: false,
  };
  try {
    const br = ctxless('ByteRange');
    const range = br instanceof PDFArray ? br.asArray().map((n: any) => n.asNumber()) : [];
    if (range.length !== 4) throw new Error('ByteRange inválido');
    const [a, b, c, d] = range;
    info.coversWholeFile = c + d >= trimmedLength(bytes);
    const contents = ctxless('Contents');
    if (!(contents instanceof PDFHexString || contents instanceof PDFString)) throw new Error('Contents ausente');
    const cms = Buffer.from(contents.asBytes());
    if (!/adbe\.pkcs7\.detached|ETSI\.CAdES\.detached/i.test(subFilter)) throw new Error(`SubFilter não suportado: ${subFilter}`);

    const signedData = parse(cms).child(1).child(0);
    const sdKids = signedData.children();
    const certsNode = sdKids.find((n) => n.tag === 0xa0);
    const certs: X509Certificate[] = certsNode ? certsNode.children().map((n) => new X509Certificate(Buffer.from(n.raw))) : [];
    const signerInfos = sdKids[sdKids.length - 1];
    const si = signerInfos.child(0);
    const siKids = si.children();
    const sid = siKids[1];
    const digestAlg = siKids[2].child(0).oid();
    let idx = 3;
    let signedAttrs: Node | null = null;
    if (siKids[idx].tag === 0xa0) signedAttrs = siKids[idx++];
    const sigAlg = siKids[idx++].child(0).oid();
    const signature = Buffer.from(siKids[idx++].content);
    const unsigned = siKids[idx]?.tag === 0xa1 ? siKids[idx] : null;

    const cert = findSigner(certs, sid) ?? certs[0];
    if (!cert) throw new Error('Certificado do signatário ausente');
    const d1 = describe(cert);
    info.signer = d1.name;
    info.cpf = d1.cpf;
    info.issuer = d1.issuerName;

    const h = createHash(hashName(digestAlg));
    h.update(bytes.subarray(a, a + b));
    h.update(bytes.subarray(c, c + d));
    const digest = h.digest();

    if (!signedAttrs) throw new Error('Assinatura sem atributos assinados');
    let md: Buffer | null = null;
    for (const attr of signedAttrs.children()) {
      const type = attr.child(0).oid();
      const val = attr.child(1).child(0);
      if (type === OID.messageDigest) md = Buffer.from(val.content);
      if (type === OID.signingTime && !info.signedAt) info.signedAt = val.time().toISOString();
    }
    const toVerify = Buffer.from(signedAttrs.raw);
    toVerify[0] = Tag.SET;
    const pub = createPublicKey(cert.publicKey.export({ type: 'spki', format: 'pem' }));
    const algo = sigAlg === OID.rsaEncryption ? hashName(digestAlg) : hashName(sigAlg);
    const sigOk = cryptoVerify(algo, toVerify, pub, signature);
    info.intact = !!md && md.equals(digest) && sigOk;
    if (!info.intact) info.error = !md || !md.equals(digest) ? 'O conteúdo foi alterado após a assinatura.' : 'A assinatura criptográfica não confere.';

    if (unsigned) {
      for (const attr of unsigned.children()) {
        if (attr.child(0).oid() === OID.timeStampToken) {
          info.timestamped = true;
          const t = timestampTime(Buffer.from(attr.child(1).child(0).raw));
          if (t) info.signedAt = t.toISOString();
        }
      }
    }
  } catch (e: any) {
    info.error = String(e?.message ?? e);
  }
  return info;
}

function findSigner(certs: X509Certificate[], sid: Node): X509Certificate | undefined {
  if (sid.tag !== Tag.SEQUENCE) return undefined;
  const serialHex = Buffer.from(sid.child(1).content).toString('hex').replace(/^0+/, '').toUpperCase();
  return certs.find((c) => c.serialNumber.replace(/^0+/, '').toUpperCase() === serialHex);
}

function trimmedLength(bytes: Uint8Array): number {
  let n = bytes.length;
  while (n > 0 && (bytes[n - 1] === 0x0a || bytes[n - 1] === 0x0d || bytes[n - 1] === 0x20 || bytes[n - 1] === 0x00)) n--;
  return n;
}
