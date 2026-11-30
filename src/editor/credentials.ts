import * as vscode from 'vscode';
import * as path from 'path';
import { Credentials, loadPfx, WrongPasswordError } from '../sign/pfx';
import { t } from '../i18n';
import { log } from '../log';

const SECRET_PREFIX = 'inkseal.pfx-password:';
const LAST_CERT = 'inkseal.lastCertificate';
const CACHE_MS = 15 * 60 * 1000;

export class CredentialStore {
  private cache: { path: string; creds: Credentials; at: number } | null = null;
  private knownSecrets = new Set<string>();

  constructor(private readonly ctx: vscode.ExtensionContext) {
    this.knownSecrets = new Set(ctx.globalState.get<string[]>('inkseal.secretKeys', []));
  }

  private cfg() {
    return vscode.workspace.getConfiguration('inkseal.signature');
  }

  /** Configured certificate, or the last one picked. */
  currentPath(): string {
    return this.cfg().get<string>('certificatePath') || this.ctx.globalState.get<string>(LAST_CERT, '');
  }

  /** Asks for a certificate file and remembers it (no extra prompts: they used to block signing). */
  async chooseCertificate(): Promise<string | undefined> {
    const picked = await vscode.window.showOpenDialog({
      title: t('pickCert'),
      openLabel: t('pickCertButton'),
      canSelectMany: false,
      filters: { [t('certFilter')]: ['pfx', 'p12'] },
    });
    if (!picked?.[0]) return undefined;
    const p = picked[0].fsPath;
    await this.ctx.globalState.update(LAST_CERT, p);
    if (this.cfg().get<string>('certificatePath')) await this.cfg().update('certificatePath', p, vscode.ConfigurationTarget.Global);
    this.cache = null;
    log(`certificate chosen: ${p}`);
    return p;
  }

  /** Loads the current certificate with a password typed in the sign dialog. */
  async load(password: string): Promise<Credentials> {
    const p = this.currentPath();
    if (!p) throw new Error(t('noCertificate'));
    if (this.cache && this.cache.path === p && Date.now() - this.cache.at < CACHE_MS) return this.cache.creds;
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(p));
    log(`reading certificate ${path.basename(p)} (${bytes.length} bytes)`);
    const creds = loadPfx(bytes, password, log);
    log(`certificate loaded: ${creds.name} — issuer ${creds.issuerName} — valid until ${creds.notAfter.toISOString()} — key ${creds.key.asymmetricKeyType} — chain ${creds.chain.length} — ICP-Brasil ${creds.icpBrasil}`);
    if (creds.notAfter.getTime() < Date.now()) throw new Error(t('expired', creds.name, creds.notAfter.toLocaleDateString()));
    if (this.cfg().get<boolean>('rememberPassword', false)) {
      const secretKey = SECRET_PREFIX + p;
      await this.ctx.secrets.store(secretKey, password);
      this.knownSecrets.add(secretKey);
      await this.ctx.globalState.update('inkseal.secretKeys', [...this.knownSecrets]);
    }
    this.cache = { path: p, creds, at: Date.now() };
    return creds;
  }

  /** Password saved in the OS keychain for the current certificate, if the user enabled it. */
  async savedPassword(): Promise<string | undefined> {
    const p = this.currentPath();
    if (!p || !this.cfg().get<boolean>('rememberPassword', false)) return undefined;
    return this.ctx.secrets.get(SECRET_PREFIX + p);
  }

  isCached(): boolean {
    const p = this.currentPath();
    return !!(this.cache && this.cache.path === p && Date.now() - this.cache.at < CACHE_MS);
  }

  async get(forceChoose = false): Promise<Credentials | undefined> {
    let p = forceChoose ? '' : this.currentPath();
    if (p && this.cache && this.cache.path === p && Date.now() - this.cache.at < CACHE_MS) return this.cache.creds;
    if (p) {
      try {
        await vscode.workspace.fs.stat(vscode.Uri.file(p));
      } catch {
        log(`certificate not found: ${p}`);
        p = '';
      }
    }
    if (!p) {
      p = (await this.chooseCertificate()) ?? '';
      if (!p) return undefined;
    }
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(p));
    log(`reading certificate ${path.basename(p)} (${bytes.length} bytes)`);
    const remember = this.cfg().get<boolean>('rememberPassword', false);
    const secretKey = SECRET_PREFIX + p;
    let password = remember ? await this.ctx.secrets.get(secretKey) : undefined;

    for (let attempt = 0; attempt < 5; attempt++) {
      if (password === undefined) {
        password = await vscode.window.showInputBox({
          title: t('password', path.basename(p)),
          password: true,
          ignoreFocusOut: true,
          prompt: attempt > 0 ? t('wrongPassword') : undefined,
        });
        if (password === undefined) {
          log('password prompt cancelled');
          return undefined;
        }
      }
      try {
        const creds = loadPfx(bytes, password, log);
        log(`certificate loaded: ${creds.name} — issuer ${creds.issuerName} — valid until ${creds.notAfter.toISOString()} — key ${creds.key.asymmetricKeyType} — chain ${creds.chain.length} — ICP-Brasil ${creds.icpBrasil}`);
        if (creds.notAfter.getTime() < Date.now()) {
          throw new Error(t('expired', creds.name, creds.notAfter.toLocaleDateString()));
        }
        if (remember) {
          await this.ctx.secrets.store(secretKey, password);
          this.knownSecrets.add(secretKey);
          await this.ctx.globalState.update('inkseal.secretKeys', [...this.knownSecrets]);
        }
        this.cache = { path: p, creds, at: Date.now() };
        return creds;
      } catch (e) {
        if (e instanceof WrongPasswordError) {
          log('wrong password');
          password = undefined;
          if (remember) await this.ctx.secrets.delete(secretKey);
          continue;
        }
        throw e;
      }
    }
    return undefined;
  }

  async forgetPasswords(): Promise<void> {
    for (const k of this.knownSecrets) await this.ctx.secrets.delete(k);
    const p = this.currentPath();
    if (p) await this.ctx.secrets.delete(SECRET_PREFIX + p);
    this.knownSecrets.clear();
    await this.ctx.globalState.update('inkseal.secretKeys', []);
    this.cache = null;
  }

  clearCache() {
    this.cache = null;
  }
}
