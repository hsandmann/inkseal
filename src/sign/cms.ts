// CMS SignedData in the CAdES profile used by PAdES (SubFilter ETSI.CAdES.detached).
import { createHash, sign as cryptoSign, X509Certificate, KeyObject } from 'crypto';
import { OID, ctx, int, nul, octets, oid, parse, seq, set, ia5, tlv } from './der';
import { requestTimestamp } from './tsa';

export interface SignaturePolicy {
  oid: string;
  hash: Buffer; // the policy's signPolicyHash field (see ICP_BRASIL_POLICIES)
  uri: string;
}

/**
 * ICP-Brasil signature policies for PAdES (http://politicas.icpbrasil.gov.br/LPA_PAdES.der).
 * `hash` is the policy's own `signPolicyHash` field (the last OCTET STRING of the policy file), which
 * is what validators compare the signature's sigPolicyHash against. It is NOT the SHA-256 of the
 * .der file published in the LPA: using that makes validar.iti.gov.br reject IdAaEtsSigPolicyId.
 */
export const ICP_BRASIL_POLICIES = {
  'AD-RB': {
    oid: '2.16.76.1.7.1.11.1.3',
    hash: Buffer.from('23E4BE4B9B362172E4EBB0E72B86A133ECE5AAD843D8651C6E38A0BA3F08FC60', 'hex'),
    uri: 'http://politicas.icpbrasil.gov.br/PA_PAdES_AD_RB_v1_3.der',
  },
  'AD-RT': {
    oid: '2.16.76.1.7.1.12.1.3',
    hash: Buffer.from('21D6E8D9F85E5626DC71307337A7CABD6FFEF8D085038746775CF0CE6BA4D3B5', 'hex'),
    uri: 'http://politicas.icpbrasil.gov.br/PA_PAdES_AD_RT_v1_3.der',
  },
} satisfies Record<string, SignaturePolicy>;

export interface CmsOptions {
  /** SHA-256 of the PDF byte ranges. */
  digest: Buffer;
  key: KeyObject;
  chain: X509Certificate[];
  policy?: SignaturePolicy | null;
  tsaUrl?: string | null;
}

function algId(o: string, withNull = true): Buffer {
  return withNull ? seq(oid(o), nul()) : seq(oid(o));
}

/** issuer Name and serialNumber TLVs copied from the certificate's own encoding. */
export function issuerAndSerial(cert: X509Certificate): { issuer: Buffer; serial: Buffer } {
  const tbs = parse(cert.raw).child(0);
  const kids = tbs.children();
  const off = kids[0].tag === 0xa0 ? 1 : 0;
  return { serial: kids[off].raw, issuer: kids[off + 2].raw };
}

function attr(type: string, ...values: Buffer[]): Buffer {
  return seq(oid(type), set(...values));
}

export async function buildCms(o: CmsOptions): Promise<Buffer> {
  const signer = o.chain[0];
  const { issuer, serial } = issuerAndSerial(signer);
  const certHash = createHash('sha256').update(signer.raw).digest();

  // ESSCertIDv2 with the default hash (SHA-256) omitted, plus IssuerSerial.
  const issuerSerial = seq(seq(ctx(4, true, issuer)), serial);
  const signingCertV2 = seq(seq(seq(octets(certHash), issuerSerial)));

  const signed: Buffer[] = [
    attr(OID.contentType, oid(OID.data)),
    attr(OID.messageDigest, octets(o.digest)),
    attr(OID.signingCertificateV2, signingCertV2),
  ];
  if (o.policy) {
    const qualifiers = seq(seq(oid(OID.spqUri), ia5(o.policy.uri)));
    signed.push(attr(OID.sigPolicyId, seq(oid(o.policy.oid), seq(algId(OID.sha256), octets(o.policy.hash)), qualifiers)));
  }
  const signedAttrsSet = set(...signed);

  const isRsa = o.key.asymmetricKeyType === 'rsa';
  const signature = cryptoSign('sha256', signedAttrsSet, o.key);
  const sigAlg = isRsa ? algId(OID.rsaEncryption) : algId(OID.ecdsaSha256, false);

  const signerInfoParts = [
    int(1),
    seq(issuer, serial),
    algId(OID.sha256),
    ctx(0, true, signedAttrsSet.subarray(headerLength(signedAttrsSet))),
    sigAlg,
    octets(signature),
  ];

  if (o.tsaUrl) {
    const token = await requestTimestamp(o.tsaUrl, createHash('sha256').update(signature).digest());
    signerInfoParts.push(ctx(1, true, attr(OID.timeStampToken, token)));
  }

  const signerInfo = seq(...signerInfoParts);
  const certs = o.chain.map((c) => c.raw);
  const signedData = seq(
    int(1),
    set(algId(OID.sha256)),
    seq(oid(OID.data)),
    ctx(0, true, ...certs),
    set(signerInfo),
  );
  return seq(oid(OID.signedData), ctx(0, true, signedData));
}

function headerLength(tlvBuf: Buffer): number {
  return parse(tlvBuf).headerLen;
}

export { tlv };
