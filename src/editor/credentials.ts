import * as vscode from 'vscode';
import * as path from 'path';
import { Credentials, loadPfx, WrongPasswordError } from '../sign/pfx';
import { t } from '../i18n';

const SECRET_PREFIX = 'inkseal.pfx-password:';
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

  async chooseCertificate(): Promise<string | undefined> {
    const picked = await vscode.window.showOpenDialog({
      title: t('pickCert'),
      canSelectMany: false,
      filters: { [t('certFilter')]: ['pfx', 'p12'] },
    });
    if (!picked?.[0]) return undefined;
    const p = picked[0].fsPath;
    const remember = await vscode.window.showInformationMessage(t('rememberCertPath'), t('yes'), t('no'));
    if (remember === t('yes')) await this.cfg().update('certificatePath', p, vscode.ConfigurationTarget.Global);
    this.cache = null;
    return p;
  }

  async get(): Promise<Credentials | undefined> {
    let p = this.cfg().get<string>('certificatePath') || '';
    if (this.cache && this.cache.path === p && Date.now() - this.cache.at < CACHE_MS) return this.cache.creds;
    if (!p) {
      p = (await this.chooseCertificate()) ?? '';
      if (!p) return undefined;
    }
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(p));
    const remember = this.cfg().get<boolean>('rememberPassword', false);
    const secretKey = SECRET_PREFIX + p;
    let password = remember ? await this.ctx.secrets.get(secretKey) : undefined;

    for (let attempt = 0; attempt < 4; attempt++) {
      if (password === undefined) {
        password = await vscode.window.showInputBox({
          title: t('password', path.basename(p)),
          password: true,
          ignoreFocusOut: true,
          prompt: attempt > 0 ? t('wrongPassword') : undefined,
        });
        if (password === undefined) return undefined;
      }
      try {
        const creds = loadPfx(bytes, password);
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
    const p = this.cfg().get<string>('certificatePath');
    if (p) await this.ctx.secrets.delete(SECRET_PREFIX + p);
    this.knownSecrets.clear();
    await this.ctx.globalState.update('inkseal.secretKeys', []);
    this.cache = null;
  }
}
