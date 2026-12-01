import type { Annotation, DocMetadata, FromWebview, PageSlot, WebviewSettings } from '../src/shared/model';

type Snapshot = { annotations: Annotation[]; metadata: DocMetadata; pages: PageSlot[] };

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
  /** Page layout; annotation `page` numbers index into it. */
  pages: PageSlot[] = [];
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  selectedId: string | null = null;
  /** Temporary replacements while dragging (not in history). */
  preview = new Map<string, Annotation>();
  settings: WebviewSettings = { author: '', colors: [], locale: 'pt', signReason: '', signLocation: '', readOnly: false, thumbnails: true, selectionToolbar: true };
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

  load(anns: Annotation[], metadata: DocMetadata | undefined, pages: PageSlot[]) {
    this.annotations = anns;
    if (metadata) this.metadata = metadata;
    this.pages = pages;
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

  private snapshot(): Snapshot {
    return { annotations: this.annotations, metadata: this.metadata, pages: this.pages };
  }

  private restore(s: Snapshot) {
    this.annotations = s.annotations;
    this.metadata = s.metadata;
    this.pages = s.pages;
    this.preview.clear();
    if (this.selectedId && !s.annotations.some((a) => a.id === this.selectedId)) this.select(null);
  }

  commit(next: Annotation[], label: string, metadata: DocMetadata = this.metadata, pages: PageSlot[] = this.pages) {
    if (this.settings.readOnly) return;
    this.undoStack.push(this.snapshot());
    this.metadata = metadata;
    this.pages = pages;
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

  /** Replaces the page layout; `map` gives each old page's new index (or -1 when deleted). */
  setPages(pages: PageSlot[], map: (oldIndex: number) => number, label: string) {
    const next: Annotation[] = [];
    for (const a of this.annotations) {
      const p = map(a.page);
      if (p >= 0) next.push(p === a.page ? a : { ...a, page: p });
    }
    this.commit(next, label, this.metadata, pages);
  }

  undo() {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(this.snapshot());
    this.restore(prev);
    this.emit();
  }

  redo() {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(this.snapshot());
    this.restore(next);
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
