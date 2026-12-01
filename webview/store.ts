import type { Annotation, DocMetadata, FromWebview, WebviewSettings } from '../src/shared/model';

declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): any; setState(s: any): void };
const api = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : { postMessage: (m: unknown) => console.log('post', m), getState: () => null, setState: () => {} };

export function post(m: FromWebview) {
  api.postMessage(m);
}

type Listener = () => void;

/** Annotation model with an undo history kept in sync with VS Code's edit stack. */
export class Store {
  annotations: Annotation[] = [];
  metadata: DocMetadata = { title: '', author: '', subject: '', keywords: '' };
  private undoStack: { annotations: Annotation[]; metadata: DocMetadata }[] = [];
  private redoStack: { annotations: Annotation[]; metadata: DocMetadata }[] = [];
  selectedId: string | null = null;
  /** Temporary replacements while dragging (not in history). */
  preview = new Map<string, Annotation>();
  settings: WebviewSettings = { author: '', colors: [], locale: 'pt', signReason: '', signLocation: '', readOnly: false };
  savedSignatures: string[] = [];
  private listeners = new Set<Listener>();
  private selListeners = new Set<Listener>();

  on(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  onSelection(fn: Listener) {
    this.selListeners.add(fn);
  }
  private emit() {
    for (const l of this.listeners) l();
  }

  load(anns: Annotation[], metadata?: DocMetadata) {
    this.annotations = anns;
    if (metadata) this.metadata = metadata;
    this.undoStack = [];
    this.redoStack = [];
    this.preview.clear();
    this.select(null);
    this.emit();
  }

  get(id: string): Annotation | undefined {
    return this.preview.get(id) ?? this.annotations.find((a) => a.id === id);
  }

  view(): Annotation[] {
    if (!this.preview.size) return this.annotations;
    const out = this.annotations.map((a) => this.preview.get(a.id) ?? a);
    for (const [id, a] of this.preview) if (!this.annotations.some((x) => x.id === id)) out.push(a);
    return out;
  }

  setPreview(a: Annotation | null, id?: string) {
    if (a) this.preview.set(a.id, a);
    else if (id) this.preview.delete(id);
    else this.preview.clear();
    this.emit();
  }

  commit(next: Annotation[], label: string, metadata: DocMetadata = this.metadata) {
    if (this.settings.readOnly) return;
    this.undoStack.push({ annotations: this.annotations, metadata: this.metadata });
    this.metadata = metadata;
    this.redoStack = [];
    this.annotations = next;
    this.preview.clear();
    if (this.selectedId && !next.some((a) => a.id === this.selectedId)) this.select(null);
    this.emit();
    post({ type: 'edit', label });
  }

  add(a: Annotation, label = 'Add annotation', select = true) {
    this.commit([...this.annotations, a], label);
    if (select) this.select(a.id);
  }

  update(id: string, fn: (a: Annotation) => Annotation, label = 'Edit annotation') {
    const cur = this.annotations.find((a) => a.id === id);
    if (!cur) return;
    const next = fn(cur);
    if (next === cur) return;
    this.commit(this.annotations.map((a) => (a.id === id ? next : a)), label);
  }

  remove(id: string, label = 'Delete annotation') {
    if (!this.annotations.some((a) => a.id === id)) return;
    this.commit(this.annotations.filter((a) => a.id !== id), label);
  }

  setMetadata(metadata: DocMetadata, label = 'Edit document properties') {
    this.commit(this.annotations, label, metadata);
  }

  undo() {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push({ annotations: this.annotations, metadata: this.metadata });
    this.annotations = prev.annotations;
    this.metadata = prev.metadata;
    this.preview.clear();
    if (this.selectedId && !prev.annotations.some((a) => a.id === this.selectedId)) this.select(null);
    this.emit();
  }

  redo() {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push({ annotations: this.annotations, metadata: this.metadata });
    this.annotations = next.annotations;
    this.metadata = next.metadata;
    this.preview.clear();
    this.emit();
  }

  select(id: string | null) {
    if (this.selectedId === id) return;
    this.selectedId = id;
    for (const l of this.selListeners) l();
    this.emit();
  }

  saveViewState(s: unknown) {
    api.setState(s);
  }
  viewState(): any {
    return api.getState();
  }
}

export const store = new Store();
