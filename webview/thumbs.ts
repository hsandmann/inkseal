// Thumbnail panel: page overview with annotations, selection, drag to reorder, drop files to insert,
// rotate and delete pages.
import { slotKey, type Annotation } from '../src/shared/model';
import type { PageView, Viewer } from './viewer';
import type { Store } from './store';
import { renderAnnotation, renderHighlightFill } from './render';
import { h } from './sidebar';
import { icons } from './icons';
import { t } from './i18n';

const SVGNS = 'http://www.w3.org/2000/svg';
const WIDTH = 116;
const MIME = 'application/x-inkseal-pages';

export interface ThumbHooks {
  goto(index: number): void;
  move(indices: number[], to: number): void;
  remove(indices: number[]): void;
  rotate(indices: number[], delta: number): void;
  insertFiles(files: File[], at: number): void;
  pick(at: number): void;
}

interface Thumb {
  page: PageView;
  el: HTMLDivElement;
  box: HTMLDivElement;
  hl: SVGGElement;
  g: SVGGElement;
  hlSvg: SVGSVGElement;
  svg: SVGSVGElement;
  scale: number;
  width: number;
  height: number;
}

export class Thumbs {
  readonly el: HTMLElement;
  private list: HTMLDivElement;
  private indicator: HTMLDivElement;
  private header: HTMLDivElement;
  private thumbs: Thumb[] = [];
  selected = new Set<number>();
  private anchorSel = -1;
  private current = 0;
  private dragging: number[] | null = null;
  private canvases = new Map<string, HTMLCanvasElement>();
  private visible = new Set<Thumb>();
  private observer: IntersectionObserver;
  private queue = Promise.resolve();
  private annTimer = 0;

  constructor(
    private viewer: Viewer,
    private store: Store,
    private hooks: ThumbHooks,
  ) {
    this.header = h('div', { class: 'thumbs-header' }) as HTMLDivElement;
    this.list = h('div', { class: 'thumbs-list', tabindex: '0', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': t('pagesPanel') }) as HTMLDivElement;
    this.indicator = h('div', { class: 'thumb-drop', hidden: true }) as HTMLDivElement;
    this.list.append(this.indicator);
    this.el = h('aside', { class: 'thumbs' }, this.header, this.list);
    this.observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const th = this.thumbs.find((x) => x.el === e.target);
        if (!th) continue;
        if (e.isIntersecting) {
          this.visible.add(th);
          this.paint(th);
        } else this.visible.delete(th);
      }
    }, { root: this.list, rootMargin: '400px 0px' });

    this.list.addEventListener('keydown', (e) => this.onKey(e));
    this.list.addEventListener('dragover', (e) => this.onDragOver(e));
    this.list.addEventListener('dragleave', (e) => {
      if (!this.list.contains(e.relatedTarget as Node)) this.indicator.hidden = true;
    });
    this.list.addEventListener('drop', (e) => this.onDrop(e));
    this.renderHeader();
  }

  private get readOnly() {
    return this.store.settings.readOnly;
  }

  renderHeader() {
    const ro = this.readOnly;
    const btn = (title: string, html: string, onclick: () => void, cls = '') =>
      h('button', { class: `tool-btn small ${cls}`, title, 'aria-label': title, html, onclick, disabled: ro });
    this.header.replaceChildren(
      h('span', { class: 'thumbs-title' }, t('pagesPanel')),
      btn(t('insertPages'), '<i class="codicon codicon-add"></i>', () => this.hooks.pick(this.insertionPoint())),
      btn(t('rotateLeft'), icons.rotateLeft, () => this.hooks.rotate(this.targets(), -90)),
      btn(t('rotateRight'), icons.rotateRight, () => this.hooks.rotate(this.targets(), 90)),
      btn(t('deletePages'), '<i class="codicon codicon-trash"></i>', () => this.hooks.remove(this.targets()), 'danger'),
    );
  }

  /** Selected pages, or the current one. */
  targets(): number[] {
    const s = [...this.selected].filter((i) => i < this.thumbs.length).sort((a, b) => a - b);
    return s.length ? s : [this.current];
  }

  private insertionPoint(): number {
    return Math.max(...this.targets()) + 1;
  }

  /** Forgets rendered thumbnails (the document was reloaded). */
  clearCache() {
    this.canvases.clear();
  }

  /** Rebuilds the list from the viewer's pages. */
  rebuild() {
    for (const th of this.thumbs) this.observer.unobserve(th.el);
    this.visible.clear();
    this.thumbs = this.viewer.pages.map((p) => this.createThumb(p));
    this.list.replaceChildren(...this.thumbs.map((x) => x.el), this.indicator);
    for (const th of this.thumbs) this.observer.observe(th.el);
    this.selected = new Set([...this.selected].filter((i) => i < this.thumbs.length));
    this.renderSelection();
    this.renderHeader();
  }

  private createThumb(page: PageView): Thumb {
    const vp = page.proxy.getViewport({ scale: 1, rotation: page.rotation });
    const scale = WIDTH / vp.width;
    const width = WIDTH, height = Math.max(8, Math.round(vp.height * scale));
    const box = h('div', { class: 'thumb-page' }) as HTMLDivElement;
    box.style.width = `${width}px`;
    box.style.height = `${height}px`;
    const mk = (cls: string) => {
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.classList.add(cls);
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      const g = document.createElementNS(SVGNS, 'g');
      g.setAttribute('transform', `matrix(${page.proxy.getViewport({ scale, rotation: page.rotation }).transform.join(' ')})`);
      svg.append(g);
      return { svg, g };
    };
    const hl = mk('thumb-hl'), an = mk('thumb-ann');
    box.append(hl.svg, an.svg);
    const label = h('div', { class: 'thumb-label' }, String(page.index + 1));
    const el = h('div', { class: 'thumb', role: 'option', draggable: this.readOnly ? 'false' : 'true', 'data-index': String(page.index) }, box, label) as HTMLDivElement;
    el.addEventListener('click', (e) => this.onClick(page.index, e));
    el.addEventListener('dragstart', (e) => this.onDragStart(page.index, e));
    el.addEventListener('dragend', () => {
      this.dragging = null;
      this.indicator.hidden = true;
      this.list.classList.remove('dragging');
    });
    const th: Thumb = { page, el, box, hl: hl.g, g: an.g, hlSvg: hl.svg, svg: an.svg, scale, width, height };
    const cached = this.canvases.get(this.cacheKey(page));
    if (cached) box.prepend(cached);
    this.drawAnnotations(th);
    return th;
  }

  private cacheKey(p: PageView) {
    return `${slotKey(p.slot)}@${p.rotation}`;
  }

  private paint(th: Thumb) {
    const key = this.cacheKey(th.page);
    if (this.canvases.has(key)) return;
    this.queue = this.queue
      .then(async () => {
        if (!this.visible.has(th) || this.canvases.has(key)) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const vp = th.page.proxy.getViewport({ scale: th.scale, rotation: th.page.rotation });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(th.width * dpr);
        canvas.height = Math.round(th.height * dpr);
        await th.page.proxy.render({ canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined }).promise;
        this.canvases.set(key, canvas);
        if (th.el.isConnected) th.box.prepend(canvas);
      })
      .catch(() => {});
  }

  /** Redraws annotations on the thumbnails (debounced; called on every model change). */
  refreshAnnotations() {
    clearTimeout(this.annTimer);
    this.annTimer = window.setTimeout(() => {
      for (const th of this.thumbs) this.drawAnnotations(th);
    }, 250);
  }

  private drawAnnotations(th: Thumb) {
    const anns: Annotation[] = this.store.annotations.filter((a) => a.page === th.page.index);
    const opts = { selectedId: null, editingId: null, zoom: th.scale };
    th.hl.replaceChildren(...anns.map(renderHighlightFill).filter((x): x is SVGGElement => !!x));
    th.g.replaceChildren(...anns.filter((a) => a.type !== 'highlight').map((a) => renderAnnotation(a, opts)));
  }

  setCurrent(i: number) {
    this.current = i;
    this.thumbs.forEach((th, k) => th.el.classList.toggle('current', k === i));
    const th = this.thumbs[i];
    if (th && !this.el.hidden && this.list !== document.activeElement && !this.dragging) {
      const r = th.el.getBoundingClientRect(), l = this.list.getBoundingClientRect();
      if (r.top < l.top || r.bottom > l.bottom) th.el.scrollIntoView({ block: 'nearest' });
    }
  }

  select(indices: number[]) {
    this.selected = new Set(indices);
    this.anchorSel = indices[0] ?? -1;
    this.renderSelection();
  }

  private renderSelection() {
    this.thumbs.forEach((th, k) => {
      const on = this.selected.has(k);
      th.el.classList.toggle('selected', on);
      th.el.setAttribute('aria-selected', String(on));
    });
  }

  private onClick(i: number, e: MouseEvent) {
    if (e.shiftKey && this.anchorSel >= 0) {
      const [a, b] = [Math.min(this.anchorSel, i), Math.max(this.anchorSel, i)];
      this.selected = new Set(Array.from({ length: b - a + 1 }, (_, k) => a + k));
    } else if (e.metaKey || e.ctrlKey) {
      if (this.selected.has(i)) this.selected.delete(i);
      else this.selected.add(i);
      this.anchorSel = i;
    } else {
      this.selected = new Set([i]);
      this.anchorSel = i;
    }
    this.renderSelection();
    this.list.focus({ preventScroll: true });
    this.hooks.goto(i);
  }

  private onKey(e: KeyboardEvent) {
    const n = this.thumbs.length;
    let handled = true;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !this.readOnly) this.hooks.remove(this.targets());
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      const cur = this.targets();
      let i = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : e.key === 'ArrowDown' ? Math.max(...cur) + 1 : Math.min(...cur) - 1;
      i = Math.max(0, Math.min(n - 1, i));
      if (e.shiftKey && this.anchorSel >= 0) {
        const [a, b] = [Math.min(this.anchorSel, i), Math.max(this.anchorSel, i)];
        this.selected = new Set(Array.from({ length: b - a + 1 }, (_, k) => a + k));
        this.renderSelection();
      } else this.select([i]);
      this.thumbs[i]?.el.scrollIntoView({ block: 'nearest' });
      this.hooks.goto(i);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      this.selected = new Set(this.thumbs.map((_, k) => k));
      this.renderSelection();
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  // ---- drag and drop ----

  private onDragStart(i: number, e: DragEvent) {
    if (this.readOnly || !e.dataTransfer) return;
    if (!this.selected.has(i)) this.select([i]);
    this.dragging = this.targets();
    e.dataTransfer.setData(MIME, JSON.stringify(this.dragging));
    e.dataTransfer.effectAllowed = 'move';
    this.list.classList.add('dragging');
  }

  /** Insertion index for a pointer position: before the first thumbnail whose middle is below it. */
  private dropIndex(clientY: number): number {
    for (let k = 0; k < this.thumbs.length; k++) {
      const r = this.thumbs[k].el.getBoundingClientRect();
      if (clientY < r.top + r.height / 2) return k;
    }
    return this.thumbs.length;
  }

  private onDragOver(e: DragEvent) {
    const types = e.dataTransfer?.types ?? [];
    const internal = !!this.dragging && types.includes(MIME);
    const files = types.includes('Files');
    if (this.readOnly || (!internal && !files)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer!.dropEffect = internal ? 'move' : 'copy';
    const idx = this.dropIndex(e.clientY);
    const ref = this.thumbs[idx] ?? this.thumbs[this.thumbs.length - 1];
    if (!ref) return;
    const listTop = this.list.getBoundingClientRect().top - this.list.scrollTop;
    const r = ref.el.getBoundingClientRect();
    const y = idx < this.thumbs.length ? r.top - 4 : r.bottom + 4;
    this.indicator.style.top = `${y - listTop}px`;
    this.indicator.hidden = false;
  }

  private onDrop(e: DragEvent) {
    const dt = e.dataTransfer;
    if (!dt || this.readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    this.indicator.hidden = true;
    const idx = this.dropIndex(e.clientY);
    if (this.dragging && dt.types.includes(MIME)) {
      const moving = this.dragging;
      this.dragging = null;
      this.hooks.move(moving, idx);
    } else if (dt.files.length) {
      this.hooks.insertFiles([...dt.files], idx);
    }
  }

  get width(): number {
    return WIDTH;
  }
}
