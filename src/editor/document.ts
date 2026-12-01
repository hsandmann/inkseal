import * as vscode from 'vscode';
import { PDFDocument } from 'pdf-lib';
import type { Annotation, DocMetadata } from '../shared/model';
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

  async reloadFromDisk(): Promise<void> {
    const bytes = await vscode.workspace.fs.readFile(this.uri);
    this.state = await analyze(bytes);
    this.backupAnnotations = null;
    this.backupMetadata = null;
    this.dirty = false;
  }

  async replaceBytes(bytes: Uint8Array): Promise<void> {
    await vscode.workspace.fs.writeFile(this.uri, bytes);
    this.state = await analyze(bytes);
    this.backupAnnotations = null;
    this.dirty = false;
  }

  /** Writes the model to `target`. When saving in place, refreshes the managed index. */
  async saveModel(model: Annotation[], metadata: DocMetadata | undefined, target: vscode.Uri = this.uri): Promise<void> {
    if (this.readOnly) return;
    const meta = metadata ? { current: metadata, original: this.state.metadata } : undefined;
    const { bytes, changed } = await saveAnnotations(this.state.bytes, this.state.managed, model, meta);
    if (!changed && target.toString() === this.uri.toString()) {
      this.dirty = false;
      return;
    }
    await vscode.workspace.fs.writeFile(target, bytes);
    if (target.toString() !== this.uri.toString()) return;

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
  }

  async backup(destination: vscode.Uri, model: Annotation[], metadata?: DocMetadata): Promise<vscode.CustomDocumentBackup> {
    await vscode.workspace.fs.writeFile(destination, Buffer.from(JSON.stringify({ annotations: model, metadata })));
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
