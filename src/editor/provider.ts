import * as vscode from 'vscode';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { randomBytes } from 'crypto';
import type { Annotation, DocMetadata, FromWebview, PageSlot, QuickAction, SignRequest, ToWebview, ViewState, WebviewSettings } from '../shared/model';
import { InksealDocument } from './document';
import { CredentialStore } from './credentials';
import { signPdf, resolvePolicy, PolicyChoice } from '../sign/signer';
import { maskCpf, WrongPasswordError } from '../sign/pfx';
import { log, showLog } from '../log';
import { locale, t } from '../i18n';
import { commentsMarkdown } from './export';

type Model = { annotations: Annotation[]; metadata: DocMetadata; pages: PageSlot[]; view: ViewState };

/** Typed array from whatever shape the webview message carried. */
function bytesOf(d: any): Uint8Array {
  if (d instanceof Uint8Array) return d;
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
  if (d && typeof d === 'object') return Uint8Array.from(Object.values(d) as number[]);
  throw new Error('Invalid file data');
}

interface PanelEntry {
  doc: InksealDocument;
  panel: vscode.WebviewPanel;
  ready: boolean;
  lastView?: ViewState;
  /** What the webview has selected (drives the Touch Bar). */
  sel?: { text: boolean; annotation: boolean };
}

export class InksealEditorProvider implements vscode.CustomEditorProvider<InksealDocument> {
  static readonly viewType = 'inkseal.pdfEditor';

  private readonly _onDidChange = new vscode.EventEmitter<vscode.CustomDocumentEditEvent<InksealDocument>>();
  readonly onDidChangeCustomDocument = this._onDidChange.event;

  private panels = new Set<PanelEntry>();
  private active: PanelEntry | undefined;
  private requestSeq = 1;
  private pending = new Map<number, (v: Model) => void>();
  private watchers = new Map<string, vscode.FileSystemWatcher>();
  private selfWrites = new Map<string, number>();

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly creds: CredentialStore,
  ) {}

  // ---- documents ----

  async openCustomDocument(uri: vscode.Uri, openContext: vscode.CustomDocumentOpenContext): Promise<InksealDocument> {
    try {
      const doc = await InksealDocument.create(uri, openContext.backupId);
      this.watch(doc);
      return doc;
    } catch (e: any) {
      vscode.window.showErrorMessage(t('loadFailed', e?.message ?? String(e)));
      throw e;
    }
  }

  private watch(doc: InksealDocument) {
    if (doc.uri.scheme !== 'file') return;
    const key = doc.uri.toString();
    const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(doc.uri.fsPath)), path.basename(doc.uri.fsPath)));
    w.onDidChange(async () => {
      const since = this.selfWrites.get(key) ?? 0;
      if (Date.now() - since < 3000 || doc.dirty) return;
      await doc.reloadFromDisk();
      this.broadcastLoad(doc);
      vscode.window.setStatusBarMessage(t('fileChanged'), 4000);
    });
    this.watchers.set(key, w);
    doc.onDidDispose(() => {
      w.dispose();
      this.watchers.delete(key);
    });
  }

  private markSelfWrite(doc: InksealDocument) {
    this.selfWrites.set(doc.uri.toString(), Date.now());
  }

  async resolveCustomEditor(doc: InksealDocument, panel: vscode.WebviewPanel): Promise<void> {
    const entry: PanelEntry = { doc, panel, ready: false };
    this.panels.add(entry);
    this.active = entry;
    const dist = vscode.Uri.joinPath(this.ctx.extensionUri, 'dist');
    panel.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    panel.webview.html = this.html(panel.webview);

    panel.onDidChangeViewState(() => {
      if (panel.active) this.active = entry;
      this.applySelectionContext(panel.active ? entry.sel : undefined);
    });
    panel.onDidDispose(() => {
      this.panels.delete(entry);
      if (this.active === entry) {
        this.active = undefined;
        this.applySelectionContext(undefined);
      }
    });
    panel.webview.onDidReceiveMessage((m: FromWebview) => this.onMessage(entry, m));
  }

  private settings(doc: InksealDocument): WebviewSettings {
    const cfg = vscode.workspace.getConfiguration('inkseal');
    let user = '';
    try {
      user = os.userInfo().username;
    } catch {
      /* ignore */
    }
    return {
      author: cfg.get<string>('author') || user,
      colors: cfg.get<string[]>('colors') ?? [],
      locale: locale(),
      signReason: cfg.get<string>('signature.reason') ?? '',
      signLocation: cfg.get<string>('signature.location') ?? '',
      readOnly: doc.readOnly,
      thumbnails: this.ctx.globalState.get<boolean>('inkseal.thumbnails', true),
      selectionToolbar: cfg.get<boolean>('selectionToolbar', true),
    };
  }

  private post(entry: PanelEntry, msg: ToWebview) {
    entry.panel.webview.postMessage(msg);
  }

  private sendLoad(entry: PanelEntry) {
    const { doc } = entry;
    this.post(entry, {
      type: 'load',
      // VS Code only transfers typed arrays whose constructor is exactly Uint8Array; a Node Buffer
      // (what fs reads return) would be JSON-serialized instead. Send a plain copy.
      pdf: new Uint8Array(doc.state.display),
      annotations: doc.backupAnnotations ?? doc.state.annotations,
      metadata: doc.backupMetadata ?? doc.state.metadata,
      pages: doc.pages,
      sources: [...doc.sources.values()].map((s) => ({ ...s, pdf: new Uint8Array(s.pdf) })),
      info: doc.state.info,
      settings: this.settings(doc),
      restoreView: entry.lastView,
    });
    this.post(entry, { type: 'savedSignatures', images: this.savedSignatures() });
    if (doc.readOnly) this.post(entry, { type: 'toast', text: t('encrypted'), kind: 'info' });
  }

  private broadcastLoad(doc: InksealDocument) {
    for (const e of this.panels) if (e.doc === doc && e.ready) this.sendLoad(e);
  }

  refreshSettings() {
    for (const e of this.panels) if (e.ready) this.post(e, { type: 'settings', settings: this.settings(e.doc) });
  }

  private savedSignatures(): string[] {
    return this.ctx.globalState.get<string[]>('inkseal.signatures', []);
  }

  private async onMessage(entry: PanelEntry, m: FromWebview) {
    switch (m.type) {
      case 'ready':
        entry.ready = true;
        this.sendLoad(entry);
        break;
      case 'edit':
        entry.doc.dirty = true;
        this._onDidChange.fire({
          document: entry.doc,
          label: m.label,
          undo: () => this.post(entry, { type: 'undo' }),
          redo: () => this.post(entry, { type: 'redo' }),
        });
        break;
      case 'model': {
        entry.lastView = m.view;
        const resolve = this.pending.get(m.requestId);
        this.pending.delete(m.requestId);
        resolve?.({ annotations: m.annotations, metadata: m.metadata, pages: m.pages, view: m.view });
        break;
      }
      case 'addFiles': {
        const files = m.files.map((f) => ({ name: f.name, data: bytesOf(f.data) }));
        await this.addSources(entry, m.requestId, files, m.refSize);
        break;
      }
      case 'pickPages': {
        const picked = await vscode.window.showOpenDialog({
          title: t('pickPages'),
          canSelectMany: true,
          filters: { [t('pagesFilter')]: ['pdf', 'png', 'jpg', 'jpeg'] },
        });
        if (!picked?.length) return;
        const files = await Promise.all(picked.map(async (u) => ({ name: path.basename(u.fsPath), data: await vscode.workspace.fs.readFile(u) })));
        await this.addSources(entry, m.requestId, files, m.refSize);
        break;
      }
      case 'selectionState':
        entry.sel = { text: m.text, annotation: m.annotation };
        if (entry.panel.active) this.applySelectionContext(entry.sel);
        break;
      case 'setThumbnails':
        await this.ctx.globalState.update('inkseal.thumbnails', m.visible);
        break;
      case 'pickImage': {
        const picked = await vscode.window.showOpenDialog({
          title: t('pickImage'),
          canSelectMany: false,
          filters: { [t('imageFilter')]: ['png', 'jpg', 'jpeg'] },
        });
        if (!picked?.[0]) return;
        const data = await vscode.workspace.fs.readFile(picked[0]);
        const isJpeg = data[0] === 0xff && data[1] === 0xd8;
        this.post(entry, { type: 'imagePicked', purpose: m.purpose, data: Buffer.from(data).toString('base64'), mime: isJpeg ? 'image/jpeg' : 'image/png' });
        break;
      }
      case 'saveSignatureImage': {
        const list = [m.image, ...this.savedSignatures().filter((s) => s !== m.image)].slice(0, 8);
        await this.ctx.globalState.update('inkseal.signatures', list);
        for (const e of this.panels) this.post(e, { type: 'savedSignatures', images: list });
        break;
      }
      case 'deleteSignatureImage': {
        const list = this.savedSignatures().filter((_, i) => i !== m.index);
        await this.ctx.globalState.update('inkseal.signatures', list);
        for (const e of this.panels) this.post(e, { type: 'savedSignatures', images: list });
        break;
      }
      case 'sign':
        await this.sign(entry, m.request);
        break;
      case 'getCertificate':
        await this.sendCertificate(entry);
        break;
      case 'chooseCertificate':
        await this.creds.chooseCertificate();
        await this.sendCertificate(entry);
        break;
      case 'error':
        vscode.window.showErrorMessage(m.text);
        break;
      case 'openExternal':
        if (/^https?:\/\//.test(m.url)) vscode.env.openExternal(vscode.Uri.parse(m.url));
        break;
    }
  }

  /** Converts files to page sources and hands them to the webview, which inserts them. */
  private async addSources(entry: PanelEntry, requestId: number, files: { name: string; data: Uint8Array }[], refSize: [number, number] | null) {
    const sources = [];
    const errors: string[] = [];
    for (const f of files) {
      try {
        sources.push(await entry.doc.addSource(f.name, f.data, refSize ?? entry.doc.defaultPageSize));
      } catch (e: any) {
        const why = String(e?.message ?? e);
        log(`insert ${f.name} failed: ${why}`);
        errors.push(t(why === 'encrypted' ? 'insertEncrypted' : why === 'unsupported' ? 'insertUnsupported' : 'insertFailed', f.name));
      }
    }
    this.post(entry, { type: 'sourcesAdded', requestId, sources: sources.map((s) => ({ ...s, pdf: new Uint8Array(s.pdf) })), errors });
  }

  /** Inserts files (e.g. selected in the Explorer) after the current page of the active PDF. */
  async insertFiles(uris: vscode.Uri[]) {
    const e = this.activeEntry();
    if (!e) {
      vscode.window.showWarningMessage(t('noActive'));
      return;
    }
    if (e.doc.readOnly) return;
    const files = await Promise.all(uris.map(async (u) => ({ name: path.basename(u.fsPath), data: await vscode.workspace.fs.readFile(u) })));
    e.panel.reveal(undefined, false);
    await this.addSources(e, 0, files, null);
  }

  private lastSel = '';
  /** Context keys for the Touch Bar buttons (only changed when they differ, setContext is async). */
  private applySelectionContext(sel: { text: boolean; annotation: boolean } | undefined) {
    const text = !!sel?.text, annotation = !!sel?.annotation;
    const key = `${text}/${annotation}`;
    if (key === this.lastSel) return;
    this.lastSel = key;
    vscode.commands.executeCommand('setContext', 'inkseal.textSelected', text);
    vscode.commands.executeCommand('setContext', 'inkseal.annotationSelected', annotation);
  }

  quickAction(action: QuickAction, color?: string) {
    const e = this.activeEntry();
    if (e) this.post(e, { type: 'quickAction', action, color });
  }

  find() {
    const e = this.activeEntry();
    if (e) this.post(e, { type: 'find' });
  }

  private requestModel(entry: PanelEntry): Promise<Model> {
    const requestId = this.requestSeq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('Webview did not answer'));
      }, 15000);
      this.pending.set(requestId, (v) => {
        clearTimeout(timer);
        resolve(v);
      });
      this.post(entry, { type: 'getModel', requestId });
    });
  }

  private entryFor(doc: InksealDocument): PanelEntry | undefined {
    if (this.active?.doc === doc) return this.active;
    for (const e of this.panels) if (e.doc === doc) return e;
    return undefined;
  }

  private async currentModel(doc: InksealDocument): Promise<{ annotations: Annotation[]; metadata: DocMetadata | undefined; pages: PageSlot[] }> {
    const e = this.entryFor(doc);
    if (!e || !e.ready) return { annotations: doc.backupAnnotations ?? doc.state.annotations, metadata: doc.backupMetadata ?? undefined, pages: doc.pages };
    const m = await this.requestModel(e);
    return { annotations: m.annotations, metadata: m.metadata, pages: m.pages };
  }

  // ---- save / revert / backup ----

  async saveCustomDocument(doc: InksealDocument): Promise<void> {
    try {
      this.markSelfWrite(doc);
      const m = await this.currentModel(doc);
      const reload = await doc.saveModel(m.annotations, m.metadata, m.pages);
      this.markSelfWrite(doc);
      if (reload) {
        this.broadcastLoad(doc);
        return;
      }
      for (const e of this.panels) {
        if (e.doc !== doc || !e.ready) continue;
        this.post(e, { type: 'settings', settings: this.settings(doc) });
        this.post(e, { type: 'info', info: doc.state.info });
      }
    } catch (e: any) {
      log(`save failed: ${e?.stack ?? e}`);
      vscode.window.showErrorMessage(t('saveFailed', e?.message ?? String(e)));
      throw e;
    }
  }

  async saveCustomDocumentAs(doc: InksealDocument, destination: vscode.Uri): Promise<void> {
    const m = await this.currentModel(doc);
    await doc.saveModel(m.annotations, m.metadata, m.pages, destination);
  }

  async revertCustomDocument(doc: InksealDocument): Promise<void> {
    await doc.reloadFromDisk();
    this.broadcastLoad(doc);
  }

  async backupCustomDocument(doc: InksealDocument, context: vscode.CustomDocumentBackupContext): Promise<vscode.CustomDocumentBackup> {
    const m = await this.currentModel(doc);
    return doc.backup(context.destination, m.annotations, m.metadata, m.pages);
  }

  // ---- commands ----

  activeEntry(): PanelEntry | undefined {
    return this.active && this.panels.has(this.active) ? this.active : undefined;
  }

  startSigning() {
    const e = this.activeEntry();
    if (!e) {
      vscode.window.showWarningMessage(t('noActive'));
      return;
    }
    this.post(e, { type: 'startSignPlacement' });
  }

  async exportComments() {
    const e = this.activeEntry();
    if (!e) {
      vscode.window.showWarningMessage(t('noActive'));
      return;
    }
    const { annotations } = await this.requestModel(e);
    const md = commentsMarkdown(path.basename(e.doc.uri.fsPath), annotations, e.doc.state.info, locale());
    const td = await vscode.workspace.openTextDocument({ language: 'markdown', content: md });
    await vscode.window.showTextDocument(td, vscode.ViewColumn.Beside);
  }

  private async sendCertificate(entry: PanelEntry) {
    const p = this.creds.currentPath();
    this.post(entry, { type: 'certificate', path: p, name: p ? path.basename(p) : '' });
  }

  private async sign(entry: PanelEntry, req: SignRequest) {
    const { doc } = entry;
    const done = (ok: boolean, error?: string, wrongPassword?: boolean) => this.post(entry, { type: 'signDone', ok, error, wrongPassword });
    try {
      log(`sign requested: visible=${req.visible} page=${req.page + 1}`);
      if (!this.creds.currentPath()) return done(false, t('noCertificate'));

      let creds;
      try {
        let password = req.password;
        if (!password && !this.creds.isCached()) password = (await this.creds.savedPassword()) ?? '';
        creds = await this.creds.load(password);
      } catch (e: any) {
        if (e instanceof WrongPasswordError) {
          log('wrong password');
          return done(false, t('wrongPassword'), true);
        }
        throw e;
      }

      if (doc.dirty) {
        const choice = await vscode.window.showWarningMessage(t('unsavedBeforeSign'), { modal: true }, t('saveAndSign'));
        if (choice !== t('saveAndSign')) return done(false);
        // Save through VS Code so its dirty marker is cleared too.
        entry.panel.reveal(undefined, false);
        await vscode.commands.executeCommand('workbench.action.files.save');
        if (doc.dirty) return done(false, t('saveFailed', ''));
      }

      const cfg = vscode.workspace.getConfiguration('inkseal.signature');
      const policyChoice = cfg.get<PolicyChoice>('policy', 'auto');
      const tsaUrl = cfg.get<string>('timestampUrl')?.trim() || null;
      const policy = resolvePolicy(policyChoice, creds, tsaUrl);
      const policyLabel = policy ? t('policyIcp', policy.uri.split('/').pop()!.replace('.der', '')) : t('policyNone');
      const ok = await vscode.window.showInformationMessage(
        t('confirmSign', creds.name, creds.cpf ? ` (CPF ${maskCpf(creds.cpf)})` : '', creds.issuerName, policyLabel, tsaUrl ? t('withTimestamp', tsaUrl) : ''),
        { modal: true },
        t('sign'),
      );
      if (ok !== t('sign')) return done(false);

      const signed = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('signing') }, () =>
        signPdf(doc.state.bytes, creds, {
          visible: req.visible,
          page: req.page,
          rect: req.rect,
          reason: req.reason || undefined,
          location: req.location || undefined,
          image: req.image,
          policy: policyChoice,
          tsaUrl,
          locale: locale(),
        }),
      );
      this.markSelfWrite(doc);
      await doc.replaceBytes(signed);
      this.markSelfWrite(doc);
      log(`signed ${doc.uri.fsPath} (${signed.length} bytes)`);
      this.broadcastLoad(doc);
      done(true);
      vscode.window.showInformationMessage(t('signed', creds.name));
    } catch (e: any) {
      const msg = e?.message ?? String(e);
      log(`sign failed: ${e?.stack ?? msg}`);
      done(false, t('signFailed', msg));
      vscode.window.showErrorMessage(t('signFailed', msg), t('showLog')).then((c) => c && showLog());
    }
  }

  async testCertificate() {
    try {
      const creds = await this.creds.get();
      if (!creds) return;
      vscode.window.showInformationMessage(
        t('certTest', creds.name, creds.issuerName, creds.notAfter.toLocaleDateString(), creds.cpf ? ` — CPF ${maskCpf(creds.cpf)}` : ''),
      );
      for (const e of this.panels) if (e.ready) this.sendCertificate(e);
    } catch (e: any) {
      log(`certificate test failed: ${e?.stack ?? e}`);
      vscode.window.showErrorMessage(t('signFailed', e?.message ?? String(e)), t('showLog')).then((c) => c && showLog());
    }
  }

  // ---- html ----

  private html(webview: vscode.Webview): string {
    const dist = vscode.Uri.joinPath(this.ctx.extensionUri, 'dist');
    // Version query so an updated install never gets stale webview files from VS Code's cache.
    let v = '0';
    try {
      v = String(Math.round(fs.statSync(path.join(this.ctx.extensionUri.fsPath, 'dist', 'webview.js')).mtimeMs));
    } catch {
      /* ignore */
    }
    const u = (...p: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(dist, ...p)).toString();
    const uv = (...p: string[]) => `${u(...p)}?v=${v}`;
    const nonce = randomBytes(16).toString('base64');
    const csp = webview.cspSource;
    const boot = {
      workerUrl: uv('pdfjs', 'pdf.worker.min.mjs'),
      cMapUrl: u('pdfjs', 'cmaps') + '/',
      standardFontDataUrl: u('pdfjs', 'standard_fonts') + '/',
      wasmUrl: u('pdfjs', 'wasm') + '/',
      locale: locale(),
    };
    return `<!DOCTYPE html>
<html lang="${locale() === 'pt' ? 'pt-BR' : 'en'}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${csp} blob: data:; style-src ${csp} 'unsafe-inline'; font-src ${csp} data:; script-src 'nonce-${nonce}' 'wasm-unsafe-eval'; worker-src blob: ${csp}; connect-src ${csp} blob: data:;">
<link rel="stylesheet" href="${uv('codicon.css')}">
<title>Inkseal</title>
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}">window.INKSEAL_BOOT = ${JSON.stringify(boot)};</script>
<script type="module" nonce="${nonce}" src="${uv('webview.js')}"></script>
</body>
</html>`;
  }
}
