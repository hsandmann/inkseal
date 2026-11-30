import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRef,
  PDFString,
  PDFContext,
} from 'pdf-lib';
import type { RGB } from '../shared/model';

export function lookup(ctx: PDFContext, o: PDFObject | undefined): PDFObject | undefined {
  return o instanceof PDFRef ? ctx.lookup(o) : o;
}

export function getDict(ctx: PDFContext, d: PDFDict, key: string): PDFDict | undefined {
  const v = lookup(ctx, d.get(PDFName.of(key)));
  return v instanceof PDFDict ? v : undefined;
}

export function getArray(ctx: PDFContext, d: PDFDict, key: string): PDFArray | undefined {
  const v = lookup(ctx, d.get(PDFName.of(key)));
  return v instanceof PDFArray ? v : undefined;
}

export function getNumber(ctx: PDFContext, d: PDFDict, key: string): number | undefined {
  const v = lookup(ctx, d.get(PDFName.of(key)));
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}

export function getName(ctx: PDFContext, d: PDFDict, key: string): string | undefined {
  const v = lookup(ctx, d.get(PDFName.of(key)));
  return v instanceof PDFName ? v.decodeText() : undefined;
}

export function getText(ctx: PDFContext, d: PDFDict, key: string): string | undefined {
  const v = lookup(ctx, d.get(PDFName.of(key)));
  if (v instanceof PDFString || v instanceof PDFHexString) return v.decodeText();
  return undefined;
}

export function numbers(ctx: PDFContext, a: PDFArray | undefined): number[] {
  if (!a) return [];
  const out: number[] = [];
  for (let i = 0; i < a.size(); i++) {
    const v = lookup(ctx, a.get(i));
    if (v instanceof PDFNumber) out.push(v.asNumber());
  }
  return out;
}

export function normRect(r: number[]): [number, number, number, number] {
  if (r.length < 4) return [0, 0, 0, 0];
  return [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
}

export function toRGB(c: number[] | undefined, fallback: RGB): RGB {
  if (!c || c.length === 0) return fallback;
  if (c.length === 1) return [c[0], c[0], c[0]];
  if (c.length === 3) return [c[0], c[1], c[2]];
  if (c.length === 4) {
    const [C, M, Y, K] = c;
    return [(1 - C) * (1 - K), (1 - M) * (1 - K), (1 - Y) * (1 - K)];
  }
  return fallback;
}

/** PDF date (D:YYYYMMDDHHmmSSOHH'mm') to ISO 8601. */
export function parsePdfDate(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+\-])?(\d{2})?'?(\d{2})?'?/.exec(s.trim());
  if (!m) return undefined;
  const [, Y, Mo = '01', D = '01', h = '00', mi = '00', se = '00', tz, th = '00', tm = '00'] = m;
  let iso = `${Y}-${Mo}-${D}T${h}:${mi}:${se}`;
  if (!tz || tz === 'Z' || tz === 'z') iso += 'Z';
  else iso += `${tz}${th}:${tm}`;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** ISO 8601 (or Date) to PDF date in local time with offset. */
export function pdfDate(input?: string | Date): string {
  const d = input ? new Date(input) : new Date();
  const p = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return (
    `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` +
    `${sign}${p(Math.trunc(off / 60))}'${p(off % 60)}'`
  );
}

export function fmt(n: number): string {
  if (!isFinite(n)) return '0';
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

export function rgbOp(c: RGB, stroke: boolean): string {
  return `${fmt(c[0])} ${fmt(c[1])} ${fmt(c[2])} ${stroke ? 'RG' : 'rg'}`;
}

/** Text string usable in any PDF text field (UTF-16BE when needed). */
export function pdfText(s: string): PDFHexString | PDFString {
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(s) ? PDFString.of(escapeLiteral(s)) : PDFHexString.fromText(s);
}

function escapeLiteral(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}
