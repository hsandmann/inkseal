import type { Annotation, ImageAnn, MarkupAnn, RGB } from '../src/shared/model';
import { newId } from '../src/shared/model';
import { computeRect, FREETEXT_PAD, LINE_HEIGHT, scaleTo, simplify, translate } from '../src/shared/geometry';
import { Store, post } from './store';
import type { PageView, Viewer } from './viewer';
import { Handle, hexToRgb } from './render';
import { t } from './i18n';

export type Tool =
  | 'select' | 'hand'
  | 'highlight' | 'underline' | 'strikeout' | 'squiggly'
  | 'note' | 'freetext'
  | 'ink' | 'square' | 'circle' | 'line' | 'arrow'
  | 'image' | 'signature';

export const MARKUP_TOOLS: Tool[] = ['highlight', 'underline', 'strikeout', 'squiggly'];

export interface ToolStyle {
  color: string;
  opacity: number;
  width: number;
  fontSize: number;
  fill: string | null;
}

const DEFAULT_STYLES: Record<string, ToolStyle> = {
  highlight: { color: '#FFD43B', opacity: 0.6, width: 1, fontSize: 12, fill: null },
  underline: { color: '#228BE6', opacity: 1, width: 1, fontSize: 12, fill: null },
  strikeout: { color: '#E03131', opacity: 1, width: 1, fontSize: 12, fill: null },
  squiggly: { color: '#E8590C', opacity: 1, width: 1, fontSize: 12, fill: null },
  note: { color: '#FFD43B', opacity: 1, width: 1, fontSize: 12, fill: null },
  freetext: { color: '#000000', opacity: 1, width: 1, fontSize: 12, fill: null },
  ink: { color: '#1C7ED6', opacity: 1, width: 2, fontSize: 12, fill: null },
  square: { color: '#E03131', opacity: 1, width: 2, fontSize: 12, fill: null },
  circle: { color: '#E03131', opacity: 1, width: 2, fontSize: 12, fill: null },
  line: { color: '#E03131', opacity: 1, width: 2, fontSize: 12, fill: null },
  arrow: { color: '#E03131', opacity: 1, width: 2, fontSize: 12, fill: null },
  image: { color: '#000000', opacity: 1, width: 1, fontSize: 12, fill: null },
  signature: { color: '#000000', opacity: 1, width: 1, fontSize: 12, fill: null },
};

type Drag =
  | { kind: 'move'; id: string; page: PageView; start: [number, number]; orig: Annotation; moved: boolean }
  | { kind: 'resize'; id: string; page: PageView; handle: Handle; orig: Annotation; startCss: [number, number] }
  | { kind: 'create'; tool: Tool; page: PageView; start: [number, number]; startCss: [number, number]; draftId: string }
  | { kind: 'ink'; page: PageView; points: number[]; draftId: string }
  | { kind: 'area'; tool: Tool; page: PageView; startCss: [number, number]; cur: [number, number] }
  | { kind: 'sign-rect'; page: PageView; startCss: [number, number]; cur: [number, number] }
  | { kind: 'pan'; x: number; y: number; sl: number; st: number };

export interface Hooks {
  render(): void;
  onToolChange(t: Tool): void;
  focusComment(id: string): void;
  openSignaturePad(): void;
  onSignRect(page: number, rect: [number, number, number, number] | null): void;
  toast(text: string): void;
}

export class Interaction {
  tool: Tool = 'select';
  styles: Record<string, ToolStyle> = structuredClone(DEFAULT_STYLES);
  editingId: string | null = null;
  drag: Drag | null = null;
  /** Placement of an image/signature following the pointer. */
  placing: { data: string; mime: 'image/png' | 'image/jpeg'; w: number; h: number; signature: boolean } | null = null;
  signPlacement = false;
  tempRect: { page: number; rect: { left: number; top: number; width: number; height: number }; cls: string } | null = null;
  private lastInk: { id: string; at: number; page: number } | null = null;
  private editorCommit: (() => void) | null = null;

  constructor(
    private viewer: Viewer,
    private store: Store,
    private hooks: Hooks,
  ) {
    const sc = viewer.scroller;
    sc.addEventListener('pointerdown', (e) => this.onDown(e));
    sc.addEventListener('pointermove', (e) => this.onHover(e));
    sc.addEventListener('dblclick', (e) => this.onDblClick(e));
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', (e) => this.onUp(e));
    window.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('paste', (e) => this.onPaste(e));
    document.addEventListener('mouseup', () => this.onMouseUpForText());
  }

  style(tool: Tool = this.tool): ToolStyle {
    return this.styles[tool] ?? this.styles.ink;
  }

  setTool(tool: Tool) {
    this.finishEditing();
    this.cancelModes();
    this.tool = tool;
    if (tool !== 'select' && tool !== 'hand') this.store.select(null);
    this.lastInk = null;
    document.body.dataset.tool = tool;
    this.hooks.onToolChange(tool);
    if (tool === 'image') {
      post({ type: 'pickImage', purpose: 'image' });
    } else if (tool === 'signature') {
      this.hooks.openSignaturePad();
    }
  }

  cancelModes() {
    if (this.placing || this.signPlacement) {
      this.placing = null;
      this.signPlacement = false;
      this.store.setPreview(null, '__ghost');
      document.body.classList.remove('placing', 'sign-placing');
      this.hooks.render();
    }
    this.tempRect = null;
  }

  startPlacement(data: string, mime: 'image/png' | 'image/jpeg', signature: boolean) {
    const img = new Image();
    img.onload = () => {
      const maxW = signature ? 150 : 220;
      const w = Math.min(maxW, img.naturalWidth * 0.75);
      const h = (w * img.naturalHeight) / Math.max(1, img.naturalWidth);
      this.placing = { data, mime, w, h, signature };
      document.body.classList.add('placing');
      this.hooks.toast(t('placeHint'));
    };
    img.src = `data:${mime};base64,${data}`;
  }

  startSignPlacement() {
    this.finishEditing();
    this.cancelModes();
    this.signPlacement = true;
    document.body.classList.add('sign-placing');
  }

  private newBase(page: number, tool: Tool) {
    const s = this.style(tool);
    return {
      id: newId(),
      page,
      color: hexToRgb(s.color),
      opacity: s.opacity,
      author: this.store.settings.author,
      date: new Date().toISOString(),
      contents: '',
      replies: [],
      statuses: [],
    };
  }

  private annIdFromTarget(target: EventTarget | null): { id: string; handle?: Handle } | null {
    const el = (target as Element | null)?.closest?.('[data-id]');
    if (!el) return null;
    return { id: el.getAttribute('data-id')!, handle: (el.getAttribute('data-handle') as Handle) || undefined };
  }

  // ---- pointer ----

  private onDown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === 'mouse') {
      if (e.button === 1) this.startPan(e);
      return;
    }
    const page = this.viewer.pageFromEvent(e);
    const readOnly = this.store.settings.readOnly;

    if (this.signPlacement) {
      if (!page) return;
      e.preventDefault();
      const r = page.el.getBoundingClientRect();
      this.drag = { kind: 'sign-rect', page, startCss: [e.clientX - r.left, e.clientY - r.top], cur: [e.clientX - r.left, e.clientY - r.top] };
      return;
    }
    if (this.placing) {
      if (!page || readOnly) return;
      e.preventDefault();
      const [x, y] = this.viewer.toPdf(page, e.clientX, e.clientY);
      const { w, h, data, mime, signature } = this.placing;
      const ann: ImageAnn = { ...this.newBase(page.index, 'image'), type: 'image', rect: [x - w / 2, y - h / 2, x + w / 2, y + h / 2], data, mime, signature };
      this.cancelModes();
      this.store.add(ann, signature ? 'Add signature' : 'Add image');
      this.setTool('select');
      return;
    }

    if (this.tool === 'hand') {
      this.startPan(e);
      return;
    }

    if (this.editingId) {
      const inEditor = (e.target as Element).closest?.('.ft-text.editing');
      if (inEditor) return;
      this.finishEditing();
    }

    if (this.tool === 'select') {
      const hit = this.annIdFromTarget(e.target);
      if (hit && page) {
        e.preventDefault();
        const a = this.store.get(hit.id);
        if (!a) return;
        this.store.select(hit.id);
        if (readOnly) return;
        if (hit.handle) {
          const r = page.el.getBoundingClientRect();
          this.drag = { kind: 'resize', id: hit.id, page, handle: hit.handle, orig: a, startCss: [e.clientX - r.left, e.clientY - r.top] };
        } else {
          this.drag = { kind: 'move', id: hit.id, page, start: this.viewer.toPdf(page, e.clientX, e.clientY), orig: a, moved: false };
        }
        return;
      }
      if (!(e.target as Element).closest?.('.textLayer span')) this.store.select(null);
      return;
    }

    if (!page || readOnly) return;

    if (MARKUP_TOOLS.includes(this.tool)) {
      const onText = (e.target as Element).closest?.('.textLayer span, .textLayer br');
      if (onText) return; // let the browser select text; handled on mouseup
      e.preventDefault();
      const r = page.el.getBoundingClientRect();
      const p: [number, number] = [e.clientX - r.left, e.clientY - r.top];
      this.drag = { kind: 'area', tool: this.tool, page, startCss: p, cur: p };
      return;
    }

    e.preventDefault();
    const pt = this.viewer.toPdf(page, e.clientX, e.clientY);
    const r = page.el.getBoundingClientRect();

    if (this.tool === 'note') {
      const base = this.newBase(page.index, 'note');
      const s = 22;
      const ann: Annotation = { ...base, type: 'note', rect: [pt[0] - s / 2, pt[1] - s / 2, pt[0] + s / 2, pt[1] + s / 2] };
      this.store.add(ann, 'Add note');
      this.setTool('select');
      this.hooks.focusComment(ann.id);
      return;
    }

    if (this.tool === 'ink') {
      this.drag = { kind: 'ink', page, points: [pt[0], pt[1]], draftId: '__draft-ink' };
      (e.target as Element).setPointerCapture?.(e.pointerId);
      this.updateInkPreview();
      return;
    }

    // freetext / square / circle / line / arrow
    this.drag = { kind: 'create', tool: this.tool, page, start: pt, startCss: [e.clientX - r.left, e.clientY - r.top], draftId: newId() };
  }

  private startPan(e: PointerEvent) {
    e.preventDefault();
    this.drag = { kind: 'pan', x: e.clientX, y: e.clientY, sl: this.viewer.scroller.scrollLeft, st: this.viewer.scroller.scrollTop };
    document.body.classList.add('panning');
  }

  private onHover(e: PointerEvent) {
    if (!this.placing) return;
    const page = this.viewer.pageFromEvent(e);
    if (!page) {
      this.store.setPreview(null, '__ghost');
      return;
    }
    const [x, y] = this.viewer.toPdf(page, e.clientX, e.clientY);
    const { w, h, data, mime, signature } = this.placing;
    this.store.setPreview({ ...this.newBase(page.index, 'image'), id: '__ghost', type: 'image', rect: [x - w / 2, y - h / 2, x + w / 2, y + h / 2], data, mime, signature, opacity: 0.6 });
  }

  private onMove(e: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    if (d.kind === 'pan') {
      this.viewer.scroller.scrollLeft = d.sl - (e.clientX - d.x);
      this.viewer.scroller.scrollTop = d.st - (e.clientY - d.y);
      return;
    }
    const r = 'page' in d ? d.page.el.getBoundingClientRect() : null;
    if (d.kind === 'move') {
      const [x, y] = this.viewer.toPdf(d.page, e.clientX, e.clientY);
      const dx = x - d.start[0], dy = y - d.start[1];
      if (!d.moved && Math.hypot(dx, dy) * this.viewer.zoom < 3) return;
      d.moved = true;
      this.store.setPreview(translate(d.orig, dx, dy));
    } else if (d.kind === 'resize') {
      this.store.setPreview(this.resized(d, e));
    } else if (d.kind === 'ink') {
      const events = (e as any).getCoalescedEvents?.() ?? [e];
      for (const ev of events) {
        const [x, y] = this.viewer.toPdf(d.page, ev.clientX, ev.clientY);
        const n = d.points.length;
        if (Math.hypot(x - d.points[n - 2], y - d.points[n - 1]) * this.viewer.zoom >= 1.2) d.points.push(x, y);
      }
      this.updateInkPreview();
    } else if (d.kind === 'create') {
      const draft = this.createDraft(d, e);
      if (draft) this.store.setPreview(draft);
    } else if ((d.kind === 'area' || d.kind === 'sign-rect') && r) {
      d.cur = [e.clientX - r.left, e.clientY - r.top];
      this.tempRect = { page: d.page.index, rect: cssRect(d.startCss, d.cur), cls: d.kind === 'sign-rect' ? 'sign-rect' : 'temp-rect' };
      this.hooks.render();
    }
  }

  private onUp(e: PointerEvent) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    document.body.classList.remove('panning');
    if (d.kind === 'move') {
      const moved = this.store.preview.get(d.id);
      if (d.moved && moved) this.store.update(d.id, () => moved, 'Move annotation');
      else this.store.setPreview(null, d.id);
    } else if (d.kind === 'resize') {
      const res = this.resized(d, e);
      this.store.update(d.id, () => res, 'Resize annotation');
    } else if (d.kind === 'ink') {
      this.store.setPreview(null, d.draftId);
      this.commitInk(d.page.index, d.points);
    } else if (d.kind === 'create') {
      const draft = this.createDraft(d, e, true);
      this.store.setPreview(null, d.draftId);
      if (!draft) return;
      if (draft.type === 'freetext') {
        this.store.setPreview(draft);
        this.startEditing(draft.id, true);
        this.setToolSilently('select');
      } else {
        this.store.add(draft, 'Add shape');
        this.setToolSilently('select');
      }
    } else if (d.kind === 'area') {
      this.tempRect = null;
      const rc = cssRect(d.startCss, d.cur);
      if (rc.width < 4 || rc.height < 4) {
        this.hooks.render();
        return;
      }
      const vp = d.page.viewport;
      const ul = vp.convertToPdfPoint(rc.left, rc.top), ur = vp.convertToPdfPoint(rc.left + rc.width, rc.top);
      const ll = vp.convertToPdfPoint(rc.left, rc.top + rc.height), lr = vp.convertToPdfPoint(rc.left + rc.width, rc.top + rc.height);
      const ann = { ...this.newBase(d.page.index, d.tool), type: d.tool, rect: [0, 0, 0, 0], quads: [...ul, ...ur, ...ll, ...lr] } as MarkupAnn;
      ann.rect = computeRect(ann);
      this.store.add(ann, 'Add markup', false);
    } else if (d.kind === 'sign-rect') {
      this.tempRect = null;
      this.cancelModes();
      let rc = cssRect(d.startCss, d.cur);
      if (rc.width < 20 || rc.height < 12) {
        // A click: default 200 x 64 pt box centred on it, kept inside the page.
        const w = 200 * this.viewer.zoom, h = 64 * this.viewer.zoom;
        const pw = d.page.el.clientWidth, ph = d.page.el.clientHeight;
        rc = { left: Math.min(Math.max(0, d.startCss[0] - w / 2), Math.max(0, pw - w)), top: Math.min(Math.max(0, d.startCss[1] - h / 2), Math.max(0, ph - h)), width: Math.min(w, pw), height: Math.min(h, ph) };
      }
      const vp = d.page.viewport;
      const a = vp.convertToPdfPoint(rc.left, rc.top), b = vp.convertToPdfPoint(rc.left + rc.width, rc.top + rc.height);
      this.hooks.onSignRect(d.page.index, [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
    }
  }

  private setToolSilently(tool: Tool) {
    this.tool = tool;
    document.body.dataset.tool = tool;
    this.hooks.onToolChange(tool);
  }

  private onDblClick(e: MouseEvent) {
    if (this.tool !== 'select') return;
    const hit = this.annIdFromTarget(e.target);
    if (!hit) return;
    const a = this.store.get(hit.id);
    if (!a) return;
    if (a.type === 'freetext' && !this.store.settings.readOnly) this.startEditing(a.id, false);
    else this.hooks.focusComment(a.id);
  }

  // ---- creation helpers ----

  private createDraft(d: Extract<Drag, { kind: 'create' }>, e: PointerEvent, final = false): Annotation | null {
    const [x, y] = this.viewer.toPdf(d.page, e.clientX, e.clientY);
    let [x0, y0] = d.start;
    let x1 = x, y1 = y;
    const s = this.style(d.tool);
    const base = { ...this.newBase(d.page.index, d.tool), id: d.draftId };
    const dist = Math.hypot(x1 - x0, y1 - y0) * this.viewer.zoom;
    if (d.tool === 'line' || d.tool === 'arrow') {
      if (final && dist < 4) return null;
      if (e.shiftKey) {
        const ang = Math.round(Math.atan2(y1 - y0, x1 - x0) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(x1 - x0, y1 - y0);
        x1 = x0 + len * Math.cos(ang);
        y1 = y0 + len * Math.sin(ang);
      }
      const ann = { ...base, type: 'line', rect: [0, 0, 0, 0], points: [x0, y0, x1, y1], width: s.width, arrowStart: false, arrowEnd: d.tool === 'arrow' } as Annotation;
      ann.rect = computeRect(ann);
      return ann;
    }
    if (d.tool === 'freetext' && final && dist < 4) {
      const h = s.fontSize * LINE_HEIGHT + FREETEXT_PAD * 2;
      return { ...base, type: 'freetext', rect: [x0, y0 - h, x0 + 200, y0], text: '', fontSize: s.fontSize, fill: s.fill ? hexToRgb(s.fill) : null, border: false };
    }
    if (final && dist < 4) return null;
    if (e.shiftKey) {
      const side = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      x1 = x0 + Math.sign(x1 - x0 || 1) * side;
      y1 = y0 + Math.sign(y1 - y0 || 1) * side;
    }
    const rect: [number, number, number, number] = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    void x0; void y0;
    if (d.tool === 'freetext') {
      return { ...base, type: 'freetext', rect, text: '', fontSize: s.fontSize, fill: s.fill ? hexToRgb(s.fill) : null, border: false };
    }
    return { ...base, type: d.tool as 'square' | 'circle', rect, width: s.width, fill: s.fill ? hexToRgb(s.fill) : null };
  }

  private updateInkPreview() {
    const d = this.drag;
    if (!d || d.kind !== 'ink') return;
    const s = this.style('ink');
    const ann = { ...this.newBase(d.page.index, 'ink'), id: d.draftId, type: 'ink', rect: [0, 0, 0, 0], paths: [d.points.slice()], width: s.width } as Annotation;
    ann.rect = computeRect(ann);
    this.store.setPreview(ann);
  }

  private commitInk(page: number, points: number[]) {
    const s = this.style('ink');
    const path = simplify(points, 0.35 / Math.max(0.5, this.viewer.zoom) + 0.15);
    const now = Date.now();
    const last = this.lastInk;
    const prev = last ? this.store.annotations.find((a) => a.id === last.id) : undefined;
    if (prev && prev.type === 'ink' && last && last.page === page && now - last.at < 2500 && prev.width === s.width && prev.color.join() === hexToRgb(s.color).join()) {
      this.store.update(prev.id, (a) => {
        const next = { ...(a as any), paths: [...(a as any).paths, path] } as Annotation;
        next.rect = computeRect(next);
        return next;
      }, 'Draw');
      this.lastInk = { id: prev.id, at: now, page };
      return;
    }
    const ann = { ...this.newBase(page, 'ink'), type: 'ink', rect: [0, 0, 0, 0], paths: [path], width: s.width } as Annotation;
    ann.rect = computeRect(ann);
    this.store.add(ann, 'Draw', false);
    this.lastInk = { id: ann.id, at: now, page };
  }

  private resized(d: Extract<Drag, { kind: 'resize' }>, e: PointerEvent | MouseEvent): Annotation {
    const a = d.orig;
    const vp = d.page.viewport;
    const r = d.page.el.getBoundingClientRect();
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    if (a.type === 'line') {
      const [x, y] = vp.convertToPdfPoint(cx, cy);
      const pts = a.points.slice() as [number, number, number, number];
      if (d.handle === 'p1') { pts[0] = x; pts[1] = y; } else { pts[2] = x; pts[3] = y; }
      const n = { ...a, points: pts };
      n.rect = computeRect(n);
      return n;
    }
    const c = this.viewer.toCss(d.page, a.rect);
    let L = c.left, T = c.top, R = c.left + c.width, B = c.top + c.height;
    const h = d.handle;
    if (h.includes('w')) L = Math.min(cx, R - 4);
    if (h.includes('e')) R = Math.max(cx, L + 4);
    if (h.includes('n')) T = Math.min(cy, B - 4);
    if (h.includes('s')) B = Math.max(cy, T + 4);
    const keepAspect = (a.type === 'image') !== e.shiftKey && h.length === 2;
    if (keepAspect) {
      const ratio = c.width / Math.max(1, c.height);
      const w = R - L, hh = B - T;
      if (w / hh > ratio) {
        const nw = hh * ratio;
        if (h.includes('w')) L = R - nw; else R = L + nw;
      } else {
        const nh = w / ratio;
        if (h.includes('n')) T = B - nh; else B = T + nh;
      }
    }
    const p1 = vp.convertToPdfPoint(L, T), p2 = vp.convertToPdfPoint(R, B);
    const rect: [number, number, number, number] = [Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1])];
    return scaleTo(a, rect);
  }

  // ---- text markup from selection ----

  private onMouseUpForText() {
    if (!MARKUP_TOOLS.includes(this.tool) || this.store.settings.readOnly) return;
    this.markupSelection(this.tool);
  }

  /** Text selected on the pages (not in inputs or the panels). */
  pageTextSelected(): boolean {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
    const node = sel.getRangeAt(0).commonAncestorContainer;
    const el = node instanceof Element ? node : node.parentElement;
    return !!el?.closest('.pages');
  }

  /**
   * Turns the current text selection into a markup annotation (Touch Bar, shortcuts, markup tools).
   * Returns the new annotations' ids.
   */
  markupSelection(tool: Tool, color?: string): string[] {
    if (!MARKUP_TOOLS.includes(tool) || this.store.settings.readOnly || !this.pageTextSelected()) return [];
    const sel = window.getSelection()!;
    const byPage = new Map<number, { rects: DOMRect[]; page: PageView }>();
    for (let i = 0; i < sel.rangeCount; i++) {
      for (const r of Array.from(sel.getRangeAt(i).getClientRects())) {
        if (r.width < 0.5 || r.height < 0.5) continue;
        const page = this.viewer.pageFromEvent({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
        if (!page) continue;
        if (r.height > page.el.clientHeight * 0.2) continue;
        const entry = byPage.get(page.index) ?? { rects: [], page };
        entry.rects.push(r);
        byPage.set(page.index, entry);
      }
    }
    const text = sel.toString();
    sel.removeAllRanges();
    if (!byPage.size) return [];
    const anns: Annotation[] = [];
    for (const { rects, page } of byPage.values()) {
      const lines = mergeLineRects(rects);
      const pr = page.el.getBoundingClientRect();
      const quads: number[] = [];
      for (const r of lines) {
        const L = r.left - pr.left, R = r.right - pr.left, T = r.top - pr.top, B = r.bottom - pr.top;
        const vp = page.viewport;
        quads.push(...vp.convertToPdfPoint(L, T), ...vp.convertToPdfPoint(R, T), ...vp.convertToPdfPoint(L, B), ...vp.convertToPdfPoint(R, B));
      }
      const base = this.newBase(page.index, tool);
      if (color) base.color = hexToRgb(color);
      const ann = { ...base, type: tool, rect: [0, 0, 0, 0], quads, quote: text.trim().slice(0, 500) } as MarkupAnn;
      ann.rect = computeRect(ann);
      anns.push(ann);
    }
    this.store.commit([...this.store.annotations, ...anns], 'Add markup');
    return anns.map((a) => a.id);
  }

  // ---- free text editing ----

  startEditing(id: string, draft: boolean) {
    this.editingId = id;
    this.editorCommit = () => {
      const div = document.querySelector<HTMLDivElement>(`[data-id="${CSS.escape(id)}"] .ft-text.editing`);
      const a = this.store.get(id);
      this.editingId = null;
      this.editorCommit = null;
      if (!div || !a || a.type !== 'freetext') {
        this.store.setPreview(null, id);
        return;
      }
      const text = div.innerText.replace(/\n$/, '');
      const minH = a.fontSize * LINE_HEIGHT + FREETEXT_PAD * 2;
      const h = Math.max(minH, Math.ceil(div.scrollHeight));
      const rect: [number, number, number, number] = [a.rect[0], a.rect[3] - h, a.rect[2], a.rect[3]];
      if (draft) {
        this.store.setPreview(null, id);
        if (text.trim()) this.store.add({ ...a, text, rect }, 'Add text');
      } else if (!text.trim()) {
        this.store.remove(id, 'Delete text');
      } else if (text !== a.text || rect[1] !== a.rect[1]) {
        this.store.update(id, (x) => ({ ...(x as any), text, rect }), 'Edit text');
      } else {
        this.hooks.render();
      }
    };
    this.hooks.render();
  }

  onEditorReady = (div: HTMLDivElement) => {
    requestAnimationFrame(() => {
      div.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(div);
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    });
    div.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        div.blur();
      }
      e.stopPropagation();
    });
    div.addEventListener('blur', () => this.finishEditing(), { once: true });
  };

  finishEditing() {
    const c = this.editorCommit;
    if (c) c();
  }

  // ---- keyboard / paste ----

  private onKey(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    const typing = target.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]');
    if (e.key === 'Escape') {
      if (typing) return;
      if (this.placing || this.signPlacement) {
        this.cancelModes();
        if (this.tool === 'image' || this.tool === 'signature') this.setTool('select');
        return;
      }
      if (this.store.selectedId) this.store.select(null);
      else if (this.tool !== 'select') this.setTool('select');
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const sel = this.store.selectedId;
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
      e.preventDefault();
      this.store.remove(sel);
      return;
    }
    if (sel && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
      this.store.update(sel, (a) => translate(a, dx, dy), 'Move annotation');
      return;
    }
    const keys: Record<string, Tool> = { v: 'select', h: 'hand', t: 'freetext', n: 'note', p: 'ink' };
    const k = keys[e.key.toLowerCase()];
    if (k) this.setTool(k);
  }

  private onPaste(e: ClipboardEvent) {
    if (this.store.settings.readOnly) return;
    const target = e.target as HTMLElement;
    if (target.closest?.('input, textarea, [contenteditable]')) return;
    const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type === 'image/png' || f.type === 'image/jpeg');
    if (!file) return;
    e.preventDefault();
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result).split(',')[1];
      const img = new Image();
      img.onload = () => {
        const page = this.viewer.pages[this.viewer.currentPage()];
        if (!page) return;
        const vp = page.proxy.getViewport({ scale: 1 });
        const w = Math.min(220, img.naturalWidth * 0.75);
        const h = (w * img.naturalHeight) / img.naturalWidth;
        const [cx, cy] = [vp.viewBox[0] + vp.width / 2, vp.viewBox[1] + vp.height / 2];
        const ann: ImageAnn = { ...this.newBase(page.index, 'image'), type: 'image', rect: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], data, mime: file.type as 'image/png' | 'image/jpeg', signature: false };
        this.store.add(ann, 'Paste image');
        this.setTool('select');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  /** Applies the toolbar style to the selected annotation. */
  applyStyleToSelection(patch: Partial<ToolStyle>) {
    const id = this.store.selectedId;
    if (!id) return;
    this.store.update(id, (a) => {
      const n: any = { ...a };
      if (patch.color) n.color = hexToRgb(patch.color) as RGB;
      if (patch.opacity !== undefined) n.opacity = patch.opacity;
      if (patch.width !== undefined && 'width' in n) n.width = patch.width;
      if (patch.fontSize !== undefined && n.type === 'freetext') n.fontSize = patch.fontSize;
      if ('fill' in patch && 'fill' in n) n.fill = patch.fill ? hexToRgb(patch.fill) : null;
      if (n.type === 'ink' || n.type === 'line') n.rect = computeRect(n);
      return n;
    }, 'Change style');
  }
}

function cssRect(a: [number, number], b: [number, number]) {
  return { left: Math.min(a[0], b[0]), top: Math.min(a[1], b[1]), width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]) };
}

/** Merges per-glyph-run client rects into one rect per line. */
function mergeLineRects(rects: DOMRect[]): DOMRect[] {
  const sorted = rects.slice().sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: DOMRect[] = [];
  for (const r of sorted) {
    const last = lines[lines.length - 1];
    if (last) {
      const overlap = Math.min(last.bottom, r.bottom) - Math.max(last.top, r.top);
      const minH = Math.min(last.height, r.height);
      if (overlap > minH * 0.5 && r.left <= last.right + minH * 1.5) {
        const left = Math.min(last.left, r.left), top = Math.min(last.top, r.top);
        lines[lines.length - 1] = new DOMRect(left, top, Math.max(last.right, r.right) - left, Math.max(last.bottom, r.bottom) - top);
        continue;
      }
    }
    lines.push(new DOMRect(r.left, r.top, r.width, r.height));
  }
  return lines;
}
