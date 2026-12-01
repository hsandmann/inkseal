import * as vscode from 'vscode';
import { PDFDocument } from 'pdf-lib';
import { identityLayout, isIdentityLayout, newId, type Annotation, type DocMetadata, type PageSlot, type PageSource } from '../shared/model';
import { toSourcePdf } from '../pdf/pages';
import { importAnnotations, snapshotOf, snapshotReply } from '../pdf/importer';
import { analyze, LoadedState, safeProperties } from '../pdf/analyze';
import { saveAnnotations } from '../pdf/writer';
import { listSignatures } from '../sign/verify';

export class InksealDocument implements vscode.CustomDocument {
  private readonly _onDidDispose = new vscode.EventEmitter<void>();
  readonly onDidDispose = this._onDidDispose.event;
  /** Model restored from a hot-exit backup, sent instead of the file's annotations. */
  backupAnnotations: Annotation[] | null = null;
  backupMetadata: DocMetadata | null = null;
  backupPages: PageSlot[] | null = null;
  /** PDFs inserted during this session (kept for undo/redo until the document is saved or reverted). */
  sources = new Map<string, PageSource & { pdf: Uint8Array }>();
  dirty = false;

  private constructor(
    readonly uri: vscode.Uri,
    public state: LoadedState,
  ) {}

  static async create(uri: vscode.Uri, backupId: string | undefined): Promise<InksealDocument> {
    const bytes = await vscode.workspace.fs.readFile(uri);
    const doc = new InksealDocument(uri, await analyze(bytes));
    if (backupId) {
      try {
        const raw = await vscode.workspace.fs.readFile(vscode.Uri.parse(backupId));
        const b = JSON.parse(Buffer.from(raw).toString('utf8'));
        doc.backupAnnotations = b.annotations;
        doc.backupMetadata = b.metadata ?? null;
        doc.backupPages = b.pages ?? null;
        for (const src of b.sources ?? []) doc.sources.set(src.id, { id: src.id, name: src.name, pageCount: src.pageCount, pdf: new Uint8Array(Buffer.from(src.pdf, 'base64')) });
        doc.dirty = true;
      } catch {
        /* ignore broken backups */
      }
    }
    return doc;
  }

  get readOnly(): boolean {
    return this.state.info.encrypted;
  }

  /** Pages to show: the backup's layout or the file's own pages. */
  get pages(): PageSlot[] {
    return this.backupPages ?? identityLayout(this.state.info.pageCount);
  }

  private clearSession() {
    this.backupAnnotations = null;
    this.backupMetadata = null;
    this.backupPages = null;
    this.sources.clear();
    this.dirty = false;
  }

  async reloadFromDisk(): Promise<void> {
    const bytes = await vscode.workspace.fs.readFile(this.uri);
    this.state = await analyze(bytes);
    this.clearSession();
  }

  async replaceBytes(bytes: Uint8Array): Promise<void> {
    await vscode.workspace.fs.writeFile(this.uri, bytes);
    this.state = await analyze(bytes);
    this.clearSession();
  }

  /** Registers a dropped or picked file (PDF, PNG or JPEG) as a source of pages. */
  async addSource(name: string, bytes: Uint8Array, refSize: [number, number]): Promise<PageSource & { pdf: Uint8Array }> {
    const { pdf, pageCount } = await toSourcePdf(bytes, refSize);
    const src = { id: newId(), name, pageCount, pdf };
    this.sources.set(src.id, src);
    return src;
  }

  /** Most common page size, used to fit images inserted without a reference page. */
  get defaultPageSize(): [number, number] {
    const s = this.state.info.properties?.pageSizes?.[0];
    return s ? [s.w, s.h] : [595, 842];
  }

  /**
   * Writes the model to `target`. When saving in place, refreshes the managed index. Returns true
   * when the page structure changed, so the editor must reload the document.
   */
  async saveModel(model: Annotation[], metadata: DocMetadata | undefined, pages?: PageSlot[], target: vscode.Uri = this.uri): Promise<boolean> {
    if (this.readOnly) return false;
    const meta = metadata ? { current: metadata, original: this.state.metadata } : undefined;
    const structural = !isIdentityLayout(pages, this.state.info.pageCount);
    const layout = structural ? { pages: pages!, sources: new Map([...this.sources].map(([id, s]) => [id, s.pdf])) } : undefined;
    const { bytes, changed } = await saveAnnotations(this.state.bytes, this.state.managed, model, meta, layout);
    if (!changed && target.toString() === this.uri.toString()) {
      this.dirty = false;
      return false;
    }
    await vscode.workspace.fs.writeFile(target, bytes);
    if (target.toString() !== this.uri.toString()) return false;

    if (structural) {
      // Page numbers, inserted pages and their annotations all change: start over from the file.
      this.state = await analyze(bytes);
      this.clearSession();
      return true;
    }

    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const imp = await importAnnotations(doc);
    // Snapshots from the model itself, so values rounded on write don't look like edits next time.
    for (const a of model) {
      const e = imp.managed.get(a.id);
      if (!e) continue;
      e.snapshot = snapshotOf(a);
      for (const r of a.replies) {
        const x = e.replies.get(r.id);
        if (x) x.snapshot = snapshotReply(r);
      }
      for (const s of a.statuses) {
        const x = e.statuses.get(s.id);
        if (x) x.snapshot = snapshotReply(s);
      }
    }
    let signatures = this.state.info.signatures;
    try {
      signatures = listSignatures(doc, bytes);
    } catch {
      /* keep */
    }
    const properties = safeProperties(doc, bytes, false) ?? this.state.info.properties;
    this.state = {
      ...this.state,
      bytes,
      managed: imp.managed,
      metadata: metadata ?? this.state.metadata,
      info: { ...this.state.info, signatures, properties },
    };
    this.dirty = false;
    this.backupAnnotations = null;
    this.backupMetadata = null;
    return false;
  }

  async backup(destination: vscode.Uri, model: Annotation[], metadata?: DocMetadata, pages?: PageSlot[]): Promise<vscode.CustomDocumentBackup> {
    const structural = !isIdentityLayout(pages, this.state.info.pageCount);
    const used = new Set((pages ?? []).map((p) => p.src));
    const sources = structural
      ? [...this.sources.values()].filter((s) => used.has(s.id)).map((s) => ({ id: s.id, name: s.name, pageCount: s.pageCount, pdf: Buffer.from(s.pdf).toString('base64') }))
      : [];
    await vscode.workspace.fs.writeFile(destination, Buffer.from(JSON.stringify({ annotations: model, metadata, pages: structural ? pages : undefined, sources })));
    return {
      id: destination.toString(),
      delete: async () => {
        try {
          await vscode.workspace.fs.delete(destination);
        } catch {
          /* ignore */
        }
      },
    };
  }

  dispose(): void {
    this._onDidDispose.fire();
    this._onDidDispose.dispose();
  }
}
