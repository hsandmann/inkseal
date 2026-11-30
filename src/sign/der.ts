// Minimal DER encoder/decoder: enough for CMS SignedData, ESS attributes and RFC 3161 messages.

export const enum Tag {
  BOOLEAN = 0x01,
  INTEGER = 0x02,
  BIT_STRING = 0x03,
  OCTET_STRING = 0x04,
  NULL = 0x05,
  OID = 0x06,
  UTF8 = 0x0c,
  PRINTABLE = 0x13,
  IA5 = 0x16,
  UTC_TIME = 0x17,
  GEN_TIME = 0x18,
  SEQUENCE = 0x30,
  SET = 0x31,
}

function lenBytes(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

export function tlv(tag: number, ...content: Buffer[]): Buffer {
  const body = Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), lenBytes(body.length), body]);
}

export const seq = (...c: Buffer[]) => tlv(Tag.SEQUENCE, ...c);
/** DER SET OF: elements sorted by their encodings. */
export const set = (...c: Buffer[]) => tlv(Tag.SET, ...c.slice().sort(Buffer.compare));
export const octets = (b: Buffer) => tlv(Tag.OCTET_STRING, b);
export const nul = () => Buffer.from([0x05, 0x00]);
export const ctx = (n: number, constructed: boolean, ...c: Buffer[]) => tlv((constructed ? 0xa0 : 0x80) | n, ...c);
export const ia5 = (s: string) => tlv(Tag.IA5, Buffer.from(s, 'latin1'));
export const bool = (v: boolean) => Buffer.from([0x01, 0x01, v ? 0xff : 0x00]);

export function int(v: number | bigint | Buffer): Buffer {
  if (Buffer.isBuffer(v)) {
    let b = v;
    while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b = b.subarray(1);
    if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
    return tlv(Tag.INTEGER, b);
  }
  let n = BigInt(v);
  const bytes: number[] = [];
  do {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  } while (n > 0n);
  if (bytes[0] & 0x80) bytes.unshift(0);
  return tlv(Tag.INTEGER, Buffer.from(bytes));
}

export function oid(s: string): Buffer {
  const parts = s.split('.').map((x) => BigInt(x));
  const out: number[] = [Number(parts[0] * 40n + parts[1])];
  for (const p of parts.slice(2)) {
    const tmp: number[] = [];
    let v = p;
    do {
      tmp.unshift(Number(v & 0x7fn));
      v >>= 7n;
    } while (v > 0n);
    for (let i = 0; i < tmp.length - 1; i++) tmp[i] |= 0x80;
    out.push(...tmp);
  }
  return tlv(Tag.OID, Buffer.from(out));
}

export function genTime(d: Date): Buffer {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const s = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return tlv(Tag.GEN_TIME, Buffer.from(s, 'latin1'));
}

// ---- decoding ----

export class Node {
  constructor(
    readonly buf: Buffer,
    readonly tag: number,
    readonly start: number, // offset of the tag byte
    readonly headerLen: number,
    readonly len: number,
  ) {}
  get end(): number {
    return this.start + this.headerLen + this.len;
  }
  /** Whole TLV bytes. */
  get raw(): Buffer {
    return this.buf.subarray(this.start, this.end);
  }
  get content(): Buffer {
    return this.buf.subarray(this.start + this.headerLen, this.end);
  }
  get constructed(): boolean {
    return (this.tag & 0x20) !== 0;
  }
  children(): Node[] {
    const out: Node[] = [];
    let p = this.start + this.headerLen;
    while (p < this.end) {
      const n = parse(this.buf, p);
      out.push(n);
      p = n.end;
    }
    return out;
  }
  child(i: number): Node {
    const c = this.children()[i];
    if (!c) throw new Error(`ASN.1: missing child ${i}`);
    return c;
  }
  oid(): string {
    const b = this.content;
    const parts: string[] = [];
    let v = 0n;
    for (let i = 0; i < b.length; i++) {
      v = (v << 7n) | BigInt(b[i] & 0x7f);
      if (!(b[i] & 0x80)) {
        if (parts.length === 0) {
          const first = v < 80n ? v / 40n : 2n;
          parts.push(String(first), String(v - first * 40n));
        } else parts.push(String(v));
        v = 0n;
      }
    }
    return parts.join('.');
  }
  text(): string {
    return this.content.toString(this.tag === Tag.UTF8 ? 'utf8' : 'latin1');
  }
  time(): Date {
    const s = this.text();
    if (this.tag === Tag.UTC_TIME) {
      const y = parseInt(s.slice(0, 2), 10);
      return new Date(`${y < 50 ? 2000 + y : 1900 + y}-${s.slice(2, 4)}-${s.slice(4, 6)}T${s.slice(6, 8)}:${s.slice(8, 10)}:${s.slice(10, 12)}Z`);
    }
    return new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}Z`);
  }
}

export function parse(buf: Buffer, offset = 0): Node {
  const tag = buf[offset];
  let p = offset + 1;
  let len = buf[p++];
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0) throw new Error('ASN.1: indefinite length not supported');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[p++];
  }
  const node = new Node(buf, tag, offset, p - offset, len);
  if (node.end > buf.length) throw new Error('ASN.1: truncated');
  return node;
}

export const OID = {
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
  sigPolicyId: '1.2.840.113549.1.9.16.2.15',
  spqUri: '1.2.840.113549.1.9.16.5.1',
  timeStampToken: '1.2.840.113549.1.9.16.2.14',
  tstInfo: '1.2.840.113549.1.9.16.1.4',
  sha1: '1.3.14.3.2.26',
  sha256: '2.16.840.1.101.3.4.2.1',
  sha384: '2.16.840.1.101.3.4.2.2',
  sha512: '2.16.840.1.101.3.4.2.3',
  rsaEncryption: '1.2.840.113549.1.1.1',
  sha256WithRSA: '1.2.840.113549.1.1.11',
  sha384WithRSA: '1.2.840.113549.1.1.12',
  sha512WithRSA: '1.2.840.113549.1.1.13',
  sha1WithRSA: '1.2.840.113549.1.1.5',
  rsaPss: '1.2.840.113549.1.1.10',
  ecdsaSha256: '1.2.840.10045.4.3.2',
  ecdsaSha384: '1.2.840.10045.4.3.3',
  ecdsaSha512: '1.2.840.10045.4.3.4',
  ecPublicKey: '1.2.840.10045.2.1',
} as const;

export function hashName(digestOid: string): string {
  switch (digestOid) {
    case OID.sha1: case OID.sha1WithRSA: return 'sha1';
    case OID.sha256: case OID.sha256WithRSA: case OID.ecdsaSha256: return 'sha256';
    case OID.sha384: case OID.sha384WithRSA: case OID.ecdsaSha384: return 'sha384';
    case OID.sha512: case OID.sha512WithRSA: case OID.ecdsaSha512: return 'sha512';
    default: throw new Error(`Unsupported digest ${digestOid}`);
  }
}
