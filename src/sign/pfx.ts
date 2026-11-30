// Loads a PKCS#12 (.pfx/.p12) file — e.g. an ICP-Brasil A1 certificate — into a key and a chain.
import forge from 'node-forge';
import { spawnSync } from 'child_process';
import { existsSync } from 'fs';
import { X509Certificate, createPrivateKey, KeyObject } from 'crypto';

export interface Credentials {
  key: KeyObject;
  cert: X509Certificate;
  /** Signer certificate first, then intermediates (as far as the file includes them). */
  chain: X509Certificate[];
  name: string;
  cpf?: string;
  cnpj?: string;
  issuerName: string;
  icpBrasil: boolean;
  notAfter: Date;
}

export class WrongPasswordError extends Error {}

/** Loads with node-forge; if that fails for any reason other than a wrong password, tries openssl. */
export function loadPfx(pfx: Uint8Array, password: string, log: (s: string) => void = () => {}): Credentials {
  try {
    return loadWithForge(pfx, password);
  } catch (e: any) {
    log(`node-forge: ${e?.message ?? e}`);
    const alt = loadWithOpenssl(pfx, password, log);
    if (alt === 'wrong-password') throw new WrongPasswordError('Senha incorreta.');
    if (alt) return alt;
    if (e instanceof WrongPasswordError) throw e;
    throw e;
  }
}

function loadWithForge(pfx: Uint8Array, password: string): Credentials {
  let p12: forge.pkcs12.Pkcs12Pfx;
  // Keep each certificate's own ASN.1 so we can re-emit its exact DER (rebuilding it from parsed
  // fields could change string types and break the issuer's signature).
  const origFromAsn1 = forge.pki.certificateFromAsn1;
  (forge.pki as any).certificateFromAsn1 = (obj: forge.asn1.Asn1, computeHash?: boolean) => {
    const c = origFromAsn1(obj, computeHash);
    (c as any).__asn1 = obj;
    return c;
  };
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(pfx).toString('binary')));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    if (/MAC could not be verified|Invalid password/i.test(msg)) throw new WrongPasswordError('Senha incorreta.');
    throw new Error(`Não foi possível ler o certificado: ${msg}`);
  } finally {
    (forge.pki as any).certificateFromAsn1 = origFromAsn1;
  }

  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ];
  const keyBag = keyBags.find((b) => b.key || (b as any).asn1);
  if (!keyBag) throw new Error('O arquivo não contém uma chave privada.');
  const key = keyBag.key
    ? createPrivateKey(forge.pki.privateKeyToPem(keyBag.key as forge.pki.rsa.PrivateKey))
    : createPrivateKey({ key: derOf((keyBag as any).asn1), format: 'der', type: 'pkcs8' });

  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
  const certs = certBags
    .map((b) => (b.cert ? (b.cert as any).__asn1 ?? forge.pki.certificateToAsn1(b.cert) : (b as any).asn1))
    .filter(Boolean)
    .map((a) => new X509Certificate(derOf(a)));
  return buildCredentials(key, certs);
}

function buildCredentials(key: KeyObject, certs: X509Certificate[]): Credentials {
  const signer = certs.find((c) => {
    try {
      return c.checkPrivateKey(key);
    } catch {
      return false;
    }
  });
  if (!signer) throw new Error('Nenhum certificado do arquivo corresponde à chave privada.');

  const chain = [signer];
  let cur = signer;
  for (let guard = 0; guard < 10; guard++) {
    const issuer = certs.find((c) => c !== cur && !chain.includes(c) && cur.checkIssued(c));
    if (!issuer) break;
    chain.push(issuer);
    if (issuer.checkIssued(issuer)) break; // root
    cur = issuer;
  }

  return { key, cert: signer, chain, ...describe(signer), notAfter: new Date(signer.validTo) };
}

const OPENSSL_CANDIDATES = ['openssl', '/opt/homebrew/bin/openssl', '/usr/local/bin/openssl', '/usr/bin/openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe', 'C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe'];

/** Fallback reader using the openssl CLI (the password goes through an environment variable). */
function loadWithOpenssl(pfx: Uint8Array, password: string, log: (s: string) => void): Credentials | 'wrong-password' | null {
  const env = { ...process.env, INKSEAL_PFX_PASSWORD: password };
  for (const bin of OPENSSL_CANDIDATES) {
    if (bin.includes('/') || bin.includes('\\')) {
      if (!existsSync(bin)) continue;
    }
    for (const extra of [[], ['-legacy']]) {
      const r = spawnSync(bin, ['pkcs12', '-nodes', '-passin', 'env:INKSEAL_PFX_PASSWORD', ...extra], { input: Buffer.from(pfx), env, timeout: 15000, maxBuffer: 16 * 1024 * 1024 });
      if (r.error) break; // binary not found
      const out = r.stdout?.toString('latin1') ?? '';
      const err = r.stderr?.toString('latin1') ?? '';
      if (r.status === 0 && out.includes('-----BEGIN')) {
        const keyPem = /-----BEGIN (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----/.exec(out)?.[0];
        const certPems = out.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
        if (!keyPem || !certPems.length) return null;
        log(`openssl (${bin}${extra.length ? ' -legacy' : ''}): OK`);
        return buildCredentials(createPrivateKey(keyPem), certPems.map((p) => new X509Certificate(p)));
      }
      log(`openssl (${bin}${extra.length ? ' -legacy' : ''}): ${err.trim().split('\n')[0]}`);
      if (/mac verify|invalid password/i.test(err)) return 'wrong-password';
      if (!/unsupported|legacy|RC2|algorithm/i.test(err)) break;
    }
  }
  return null;
}

function derOf(a: forge.asn1.Asn1): Buffer {
  return Buffer.from(forge.asn1.toDer(a).getBytes(), 'binary');
}

/** Name, CPF/CNPJ and issuer from an ICP-Brasil style certificate (CN = "NAME:CPF"). */
export function describe(cert: X509Certificate): { name: string; cpf?: string; cnpj?: string; issuerName: string; icpBrasil: boolean } {
  const cn = field(cert.subject, 'CN') ?? cert.subject;
  let name = cn;
  let cpf: string | undefined;
  let cnpj: string | undefined;
  const m = /^(.*?):(\d{11}|\d{14})$/.exec(cn);
  if (m) {
    name = m[1];
    if (m[2].length === 11) cpf = m[2];
    else cnpj = m[2];
  }
  // ICP-Brasil "otherName" with the holder's CPF (2.16.76.1.3.1) lives in the SAN; Node prints it raw.
  const issuerName = field(cert.issuer, 'CN') ?? cert.issuer;
  const icpBrasil = /ICP-Brasil/i.test(cert.subject + '\n' + cert.issuer);
  return { name, cpf, cnpj, issuerName, icpBrasil };
}

function field(dn: string, key: string): string | undefined {
  for (const line of dn.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0 && line.slice(0, i).trim() === key) return line.slice(i + 1).trim();
  }
  return undefined;
}

export function maskCpf(cpf: string): string {
  return `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;
}
