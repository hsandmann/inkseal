import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from 'pdfjs-dist';

declare global {
  interface Window {
    INKSEAL_BOOT: { workerUrl: string; cMapUrl: string; standardFontDataUrl: string; wasmUrl: string; locale: 'pt' | 'en' };
  }
}

const SVGNS = 'http://www.w3.org/2000/svg';

export interface PageView {
  index: number;
  proxy: PDFPageProxy;
  el: HTMLDivElement;
  canvas: HTMLCanvasElement | null;
  textEl: HTMLDivElement;
  svg: SVGSVGElement;
  /** Group whose transform maps PDF user space to CSS pixels. */
  g: SVGGElement;
  /** Overlay group in CSS pixel space (handles, previews that must not scale). */
  overlay: SVGGElement;
  /** Highlight layer, blended (multiply) directly with the page canvas. */
  hlSvg: SVGSVGElement;
  hlG: SVGGElement;
  viewport: PageViewport;
  rendered: number; // zoom the canvas was rendered at (0 = none)
  renderTask: pdfjs.RenderTask | null;
  textLayer: pdfjs.TextLayer | null;
  textReady: Promise<void> | null;
}

// The worker script is fetched once and served from a blob URL (webview resources are cross-origin
// for Worker). Each document gets its own Worker, terminated when the document closes, so a reload
// never reuses a worker that pdf.js is still tearing down.
let workerBlobUrl: Promise<string> | null = null;
function workerUrl(): Promise<string> {
  workerBlobUrl ??= fetch(window.INKSEAL_BOOT.workerUrl)
    .then((r) => r.text())
    .then((src) => URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  return workerBlobUrl;
}

export type ZoomMode = number | 'fit-width' | 'fit-page';

export class Viewer {
  readonly scroller: HTMLDivElement;
  readonly pagesEl: HTMLDivElement;
  pdf: PDFDocumentProxy | null = null;
  pages: PageView[] = [];
  zoom = 1;
  zoomMode: ZoomMode = 'fit-width';
  onPageRendered: (p: PageView) => void = () => {};
  onLayout: () => void = () => {};
  onPageChange: (index: number) => void = () => {};
  private observer: IntersectionObserver;
  private visible = new Set<number>();
  private renderQueue = Promise.resolve();
  private loadingTask: pdfjs.PDFDocumentLoadingTask | null = null;
  private pdfWorker: pdfjs.PDFWorker | null = null;
  private webWorker: Worker | null = null;
  private lastPage = -1;

  constructor(parent: HTMLElement) {
    this.scroller = document.createElement('div');
    this.scroller.className = 'viewer';
    this.pagesEl = document.createElement('div');
    this.pagesEl.className = 'pages';
    this.scroller.appendChild(this.pagesEl);
    parent.appendChild(this.scroller);
    this.observer = new IntersectionObserver((entries) => this.onIntersect(entries), { root: this.scroller, rootMargin: '600px 0px' });
    this.scroller.addEventListener('scroll', () => this.reportPage(), { passive: true });
    new ResizeObserver(() => {
      if (typeof this.zoomMode !== 'number') this.applyZoom(this.zoomMode, false);
    }).observe(this.scroller);
  }

  private opening: Promise<void> = Promise.resolve();

  /** Opens a document; calls are serialized so a reload waits for the previous one to finish. */
  open(data: Uint8Array): Promise<void> {
    const run = this.opening.catch(() => {}).then(() => this.openNow(data));
    this.opening = run;
    return run;
  }

  private async openNow(data: Uint8Array): Promise<void> {
    await this.close();
    this.webWorker = new Worker(await workerUrl(), { type: 'module' });
    this.pdfWorker = new pdfjs.PDFWorker({ port: this.webWorker as any });
    const boot = window.INKSEAL_BOOT;
    this.loadingTask = pdfjs.getDocument({
      data: data.slice(),
      cMapUrl: boot.cMapUrl,
      cMapPacked: true,
      standardFontDataUrl: boot.standardFontDataUrl,
      wasmUrl: boot.wasmUrl,
      useWorkerFetch: false,
      enableXfa: false,
      worker: this.pdfWorker,
    });
    this.pdf = await this.loadingTask.promise;
    const proxies = await Promise.all(Array.from({ length: this.pdf.numPages }, (_, i) => this.pdf!.getPage(i + 1)));
    this.pages = proxies.map((proxy, index) => this.createPage(proxy, index));
    this.applyZoom(this.zoomMode, false);
  }

  async close(): Promise<void> {
    for (const p of this.pages) {
      p.renderTask?.cancel();
      p.textLayer?.cancel();
      this.observer.unobserve(p.el);
    }
    this.pages = [];
    this.visible.clear();
    this.pagesEl.textContent = '';
    const task = this.loadingTask;
    this.loadingTask = null;
    this.pdf = null;
    const pdfWorker = this.pdfWorker, webWorker = this.webWorker;
    this.pdfWorker = null;
    this.webWorker = null;
    if (task) {
      try {
        await task.destroy();
      } catch {
        /* already gone */
      }
    }
    try {
      pdfWorker?.destroy();
    } catch {
      /* ignore */
    }
    webWorker?.terminate();
  }

  private createPage(proxy: PDFPageProxy, index: number): PageView {
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.index = String(index);
    const textEl = document.createElement('div');
    textEl.className = 'textLayer';
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.classList.add('annots');
    const g = document.createElementNS(SVGNS, 'g');
    const overlay = document.createElementNS(SVGNS, 'g');
    overlay.classList.add('overlay');
    svg.append(g, overlay);
    const hlSvg = document.createElementNS(SVGNS, 'svg');
    hlSvg.classList.add('hl-layer');
    const hlG = document.createElementNS(SVGNS, 'g');
    hlSvg.append(hlG);
    el.append(hlSvg, textEl, svg);
    this.pagesEl.appendChild(el);
    this.observer.observe(el);
    return { index, proxy, el, canvas: null, textEl, svg, g, overlay, hlSvg, hlG, viewport: proxy.getViewport({ scale: 1 }), rendered: 0, renderTask: null, textLayer: null, textReady: null };
  }

  /** CSS pixels available for the page width. */
  private availWidth() {
    return Math.max(200, this.scroller.clientWidth - 48);
  }

  applyZoom(mode: ZoomMode, keepAnchor = true) {
    if (!this.pages.length) {
      this.zoomMode = mode;
      return;
    }
    const anchor = keepAnchor ? this.anchor() : null;
    const base = this.pages[0].proxy.getViewport({ scale: 1 });
    let z: number;
    if (mode === 'fit-width') z = this.availWidth() / base.width;
    else if (mode === 'fit-page') z = Math.min(this.availWidth() / base.width, (this.scroller.clientHeight - 32) / base.height);
    else z = mode;
    z = Math.min(8, Math.max(0.1, z));
    this.zoomMode = mode;
    if (Math.abs(z - this.zoom) < 1e-4 && this.pages[0].viewport.scale === z) return;
    this.zoom = z;
    for (const p of this.pages) {
      p.viewport = p.proxy.getViewport({ scale: z });
      p.el.style.width = `${Math.floor(p.viewport.width)}px`;
      p.el.style.height = `${Math.floor(p.viewport.height)}px`;
      p.el.style.setProperty('--total-scale-factor', String(z));
      p.el.style.setProperty('--scale-round-x', '1px');
      p.el.style.setProperty('--scale-round-y', '1px');
      p.svg.setAttribute('width', String(p.viewport.width));
      p.svg.setAttribute('height', String(p.viewport.height));
      p.svg.setAttribute('viewBox', `0 0 ${p.viewport.width} ${p.viewport.height}`);
      p.g.setAttribute('transform', `matrix(${p.viewport.transform.join(' ')})`);
      for (const [k, v] of [['width', p.viewport.width], ['height', p.viewport.height]] as const) p.hlSvg.setAttribute(k, String(v));
      p.hlSvg.setAttribute('viewBox', `0 0 ${p.viewport.width} ${p.viewport.height}`);
      p.hlG.setAttribute('transform', `matrix(${p.viewport.transform.join(' ')})`);
      if (p.textLayer) p.textLayer.update({ viewport: p.viewport });
    }
    if (anchor) this.restoreAnchor(anchor);
    this.onLayout();
    for (const i of this.visible) this.schedule(this.pages[i]);
  }

  private anchor(): { page: number; fx: number; fy: number } | null {
    const p = this.pageAtViewportCenter();
    if (!p) return null;
    const r = p.el.getBoundingClientRect();
    const s = this.scroller.getBoundingClientRect();
    return { page: p.index, fx: (s.left + s.width / 2 - r.left) / r.width, fy: (s.top + s.height / 2 - r.top) / r.height };
  }

  private restoreAnchor(a: { page: number; fx: number; fy: number }) {
    const p = this.pages[a.page];
    if (!p) return;
    this.scroller.scrollTop = p.el.offsetTop + a.fy * p.el.offsetHeight - this.scroller.clientHeight / 2;
    this.scroller.scrollLeft = p.el.offsetLeft + a.fx * p.el.offsetWidth - this.scroller.clientWidth / 2;
  }

  pageAtViewportCenter(): PageView | undefined {
    const s = this.scroller.getBoundingClientRect();
    const y = s.top + s.height / 2;
    let best: PageView | undefined;
    let bestD = Infinity;
    for (const p of this.pages) {
      const r = p.el.getBoundingClientRect();
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
      if (d === 0) break;
    }
    return best;
  }

  currentPage(): number {
    return this.pageAtViewportCenter()?.index ?? 0;
  }

  private reportPage() {
    const i = this.currentPage();
    if (i !== this.lastPage) {
      this.lastPage = i;
      this.onPageChange(i);
    }
  }

  private onIntersect(entries: IntersectionObserverEntry[]) {
    for (const e of entries) {
      const i = Number((e.target as HTMLElement).dataset.index);
      if (e.isIntersecting) {
        this.visible.add(i);
        this.schedule(this.pages[i]);
      } else {
        this.visible.delete(i);
        this.release(this.pages[i]);
      }
    }
  }

  private schedule(p: PageView | undefined) {
    if (!p) return;
    this.renderQueue = this.renderQueue.then(() => this.render(p)).catch(() => {});
  }

  private release(p: PageView | undefined) {
    if (!p) return;
    p.renderTask?.cancel();
    p.renderTask = null;
    if (p.canvas) {
      p.canvas.width = p.canvas.height = 0;
      p.canvas.remove();
      p.canvas = null;
    }
    p.rendered = 0;
  }

  private async render(p: PageView) {
    if (!this.visible.has(p.index) || p.rendered === this.zoom) return;
    const zoom = this.zoom;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const vp = p.viewport;
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = `${Math.floor(vp.width)}px`;
    canvas.style.height = `${Math.floor(vp.height)}px`;
    p.renderTask?.cancel();
    const task = p.proxy.render({
      canvas,
      viewport: vp,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS,
    });
    p.renderTask = task;
    try {
      await task.promise;
    } catch {
      return;
    }
    if (zoom !== this.zoom || !this.visible.has(p.index)) return;
    if (p.canvas) p.canvas.replaceWith(canvas);
    else p.el.prepend(canvas);
    p.canvas = canvas;
    p.rendered = zoom;
    if (!p.textLayer) {
      p.textLayer = new pdfjs.TextLayer({ textContentSource: p.proxy.streamTextContent({ includeMarkedContent: true, disableNormalization: true }), container: p.textEl, viewport: vp });
      p.textReady = p.textLayer.render().catch(() => {});
    }
    this.onPageRendered(p);
  }

  /** Client point -> PDF user space of a page. */
  toPdf(p: PageView, clientX: number, clientY: number): [number, number] {
    const r = p.el.getBoundingClientRect();
    const [x, y] = p.viewport.convertToPdfPoint(clientX - r.left, clientY - r.top);
    return [x, y];
  }

  /** PDF rect -> CSS rect relative to the page element. */
  toCss(p: PageView, rect: number[]): { left: number; top: number; width: number; height: number } {
    const pts = [
      p.viewport.convertToViewportPoint(rect[0], rect[1]),
      p.viewport.convertToViewportPoint(rect[2], rect[3]),
      p.viewport.convertToViewportPoint(rect[0], rect[3]),
      p.viewport.convertToViewportPoint(rect[2], rect[1]),
    ];
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const left = Math.min(...xs), top = Math.min(...ys);
    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
  }

  pageFromEvent(e: { clientX: number; clientY: number }): PageView | undefined {
    for (const p of this.pages) {
      const r = p.el.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return p;
    }
    return undefined;
  }

  scrollToPage(index: number, rect?: number[]) {
    const p = this.pages[index];
    if (!p) return;
    let top = p.el.offsetTop - 12;
    if (rect) {
      const c = this.toCss(p, rect);
      top = p.el.offsetTop + c.top - this.scroller.clientHeight / 3;
      const left = p.el.offsetLeft + c.left - this.scroller.clientWidth / 3;
      this.scroller.scrollTo({ top, left: Math.max(0, left), behavior: 'smooth' });
      return;
    }
    this.scroller.scrollTo({ top, behavior: 'smooth' });
  }

  async pageText(index: number): Promise<{ str: string; rect: [number, number, number, number] }[]> {
    const p = this.pages[index];
    if (!p) return [];
    const tc = await p.proxy.getTextContent();
    const out: { str: string; rect: [number, number, number, number] }[] = [];
    for (const it of tc.items as any[]) {
      if (!it.str) continue;
      const [a, b, , d, e, f] = it.transform;
      const h = Math.hypot(b, d) || it.height || 10;
      void a;
      out.push({ str: it.str, rect: [e, f - h * 0.2, e + it.width, f + h * 0.8] });
    }
    return out;
  }
}
