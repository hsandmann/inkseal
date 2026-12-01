// Find in document (Cmd/Ctrl+F): searches the text of every page, ignoring case and accents, and
// draws the matches in the page's blended highlight layer.
import { slotKey } from '../src/shared/model';
import type { PageView, Viewer } from './viewer';
import { h } from './sidebar';
import { t } from './i18n';

const SVGNS = 'http://www.w3.org/2000/svg';

interface Item {
  str: string;
  /** Text matrix in PDF user space. */
  m: number[];
  width: number;
}

interface PageText {
  items: Item[];
  /** Normalized text of the page. */
  text: string;
  /** For each normalized char: [item, char offset in item] or null for separators. */
  map: ([number, number] | null)[];
}

interface Match {
  page: number;
  /** Quads in PDF user space, 8 numbers each (x1 y1 x2 y2 x3 y3 x4 y4 around the polygon). */
  polys: number[][];
}

const measureCtx = (() => {
  const c = document.createElement('canvas').getContext('2d')!;
  c.font = '100px sans-serif';
  return c;
})();

function fold(s: string, caseSensitive: boolean): string {
  const n = s.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  return caseSensitive ? n : n.toLowerCase();
}

/** Builds the searchable text of a page, keeping a map back to text items. */
function indexPage(items: Item[], eols: boolean[], caseSensitive: boolean): PageText {
  let text = '';
  const map: ([number, number] | null)[] = [];
  const pushSpace = () => {
    if (text.length && text[text.length - 1] !== ' ') {
      text += ' ';
      map.push(null);
    }
  };
  items.forEach((it, ii) => {
    const s = it.str;
    // A word broken by a hyphen at the end of a line is joined ("infor-" + "mation").
    const hyphenated = eols[ii] && /\p{Ll}-$/u.test(s);
    for (let ci = 0; ci < s.length; ci++) {
      if (hyphenated && ci === s.length - 1) break;
      const ch = s[ci];
      if (/\s/.test(ch)) {
        pushSpace();
        continue;
      }
      for (const f of fold(ch, caseSensitive)) {
        text += f;
        map.push([ii, ci]);
      }
    }
    if (eols[ii] && !hyphenated) pushSpace();
  });
  return { items, text, map };
}

export class Search {
  readonly el: HTMLDivElement;
  private input: HTMLInputElement;
  private countEl: HTMLSpanElement;
  private caseBtn: HTMLButtonElement;
  private caseSensitive = false;
  private raw = new Map<string, { items: Item[]; eols: boolean[] }>();
  private matches: Match[] = [];
  private current = -1;
  private run = 0;
  private timer = 0;
  private complete = false;

  constructor(private viewer: Viewer) {
    this.input = h('input', { class: 'find-input', type: 'text', placeholder: t('find'), 'aria-label': t('find'), spellcheck: 'false' }) as HTMLInputElement;
    this.countEl = h('span', { class: 'find-count' }) as HTMLSpanElement;
    this.caseBtn = h('button', { class: 'tool-btn small', title: t('matchCase'), 'aria-pressed': 'false', html: '<i class="codicon codicon-case-sensitive"></i>', onclick: () => this.toggleCase() }) as HTMLButtonElement;
    this.el = h(
      'div',
      { class: 'find-widget', hidden: true, role: 'search' },
      this.input,
      this.countEl,
      this.caseBtn,
      h('button', { class: 'tool-btn small', title: `${t('findPrev')} (⇧Enter)`, html: '<i class="codicon codicon-arrow-up"></i>', onclick: () => this.step(-1) }),
      h('button', { class: 'tool-btn small', title: `${t('findNext')} (Enter)`, html: '<i class="codicon codicon-arrow-down"></i>', onclick: () => this.step(1) }),
      h('button', { class: 'tool-btn small', title: `${t('close')} (Esc)`, html: '<i class="codicon codicon-close"></i>', onclick: () => this.close() }),
    ) as HTMLDivElement;
    this.input.addEventListener('input', () => {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.search(true), 180);
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.step(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });
    window.addEventListener('keydown', (e) => this.onKey(e), true);
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  private onKey(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      this.open();
    } else if ((mod && e.key.toLowerCase() === 'g') || e.key === 'F3') {
      if (!this.isOpen) return;
      e.preventDefault();
      e.stopPropagation();
      this.step(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape' && this.isOpen && !(e.target as HTMLElement).closest?.('input, textarea, [contenteditable]')) {
      this.close();
    }
  }

  open() {
    const sel = window.getSelection()?.toString().trim() ?? '';
    const wasOpen = this.isOpen;
    this.el.hidden = false;
    if (sel && sel.length < 200 && !sel.includes('\n') && sel !== this.input.value) {
      this.input.value = sel;
      this.search(true);
    } else if (!wasOpen && this.input.value) {
      this.search(false);
    }
    this.input.focus();
    this.input.select();
  }

  close() {
    this.el.hidden = true;
    this.run++;
    this.matches = [];
    this.current = -1;
    for (const p of this.viewer.pages) p.findG.replaceChildren();
  }

  private toggleCase() {
    this.caseSensitive = !this.caseSensitive;
    this.caseBtn.classList.toggle('active', this.caseSensitive);
    this.caseBtn.setAttribute('aria-pressed', String(this.caseSensitive));
    this.search(false);
    this.input.focus();
  }

  /** Pages changed (insert, reorder, rotate, reload): search again with the same query. */
  refresh() {
    if (this.isOpen && this.input.value.trim()) this.search(false);
  }

  /** Forgets cached page text (the document was reloaded). */
  reset() {
    this.raw.clear();
    this.refresh();
  }

  private async textOf(p: PageView): Promise<{ items: Item[]; eols: boolean[] }> {
    const key = slotKey(p.slot);
    let r = this.raw.get(key);
    if (!r) {
      const tc = await p.proxy.getTextContent();
      const items: Item[] = [];
      const eols: boolean[] = [];
      for (const it of tc.items as any[]) {
        if (typeof it.str !== 'string') continue;
        if (!it.str && it.hasEOL && eols.length) {
          eols[eols.length - 1] = true;
          continue;
        }
        items.push({ str: it.str, m: it.transform, width: it.width });
        eols.push(!!it.hasEOL);
      }
      r = { items, eols };
      this.raw.set(key, r);
    }
    return r;
  }

  private async search(jumpToFirst: boolean) {
    const run = ++this.run;
    const q = fold(this.input.value.trim().replace(/\s+/g, ' '), this.caseSensitive);
    const prevPage = this.current >= 0 ? this.matches[this.current]?.page : undefined;
    this.matches = [];
    this.current = -1;
    this.complete = false;
    for (const p of this.viewer.pages) p.findG.replaceChildren();
    if (!q) {
      this.countEl.textContent = '';
      this.el.classList.remove('no-results');
      return;
    }
    const startPage = prevPage ?? this.viewer.currentPage();
    const pages = [...this.viewer.pages];
    for (const p of pages) {
      let raw;
      try {
        raw = await this.textOf(p);
      } catch {
        continue;
      }
      if (run !== this.run) return;
      const pt = indexPage(raw.items, raw.eols, this.caseSensitive);
      let from = 0;
      const found: Match[] = [];
      for (;;) {
        const i = pt.text.indexOf(q, from);
        if (i < 0) break;
        found.push({ page: p.index, polys: polysFor(pt, i, i + q.length) });
        from = i + Math.max(1, q.length);
      }
      if (found.length) {
        this.matches.push(...found);
        this.draw(p);
        // Jump to the first match at or after the page in view as soon as it is known.
        if (this.current < 0 && (p.index >= startPage || !jumpToFirst)) {
          this.current = this.matches.length - found.length;
          this.drawAll();
          if (jumpToFirst) this.revealCurrent();
        }
      }
      this.updateCount();
      // Yield so typing stays responsive on long documents.
      if (p.index % 8 === 7) await new Promise((r) => setTimeout(r, 0));
    }
    if (run !== this.run) return;
    this.complete = true;
    if (this.current < 0 && this.matches.length) {
      this.current = 0;
      this.drawAll();
      if (jumpToFirst) this.revealCurrent();
    }
    this.updateCount();
  }

  private updateCount() {
    const n = this.matches.length;
    const more = this.complete ? '' : '+';
    this.countEl.textContent = n ? t('findCount').replace('{0}', String(this.current + 1)).replace('{1}', `${n}${more}`) : this.complete ? t('noResults') : '…';
    this.el.classList.toggle('no-results', this.complete && !n);
  }

  private step(dir: 1 | -1) {
    if (!this.matches.length) {
      if (this.input.value.trim()) this.search(true);
      return;
    }
    this.current = (this.current + dir + this.matches.length) % this.matches.length;
    this.drawAll();
    this.revealCurrent();
    this.updateCount();
  }

  private revealCurrent() {
    const m = this.matches[this.current];
    if (!m) return;
    const xs = m.polys.flatMap((q) => [q[0], q[2], q[4], q[6]]), ys = m.polys.flatMap((q) => [q[1], q[3], q[5], q[7]]);
    this.viewer.reveal(m.page, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
  }

  private drawAll() {
    const pages = new Set(this.matches.map((m) => m.page));
    for (const p of this.viewer.pages) if (pages.has(p.index)) this.draw(p);
  }

  /** Draws the page's matches; called again after zoom since the layer scales with the page. */
  draw(p: PageView) {
    if (!this.isOpen) return;
    const cur = this.matches[this.current];
    const nodes: SVGElement[] = [];
    for (const m of this.matches) {
      if (m.page !== p.index) continue;
      for (const q of m.polys) {
        const poly = document.createElementNS(SVGNS, 'polygon');
        poly.setAttribute('points', `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[4]},${q[5]} ${q[6]},${q[7]}`);
        poly.setAttribute('class', m === cur ? 'find-hit current' : 'find-hit');
        nodes.push(poly);
      }
    }
    p.findG.replaceChildren(...nodes);
  }
}

/** Polygons (one per text item touched) for normalized range [start, end). */
function polysFor(pt: PageText, start: number, end: number): number[][] {
  const ranges = new Map<number, [number, number]>();
  for (let i = start; i < end; i++) {
    const m = pt.map[i];
    if (!m) continue;
    const r = ranges.get(m[0]);
    if (r) {
      r[0] = Math.min(r[0], m[1]);
      r[1] = Math.max(r[1], m[1] + 1);
    } else ranges.set(m[0], [m[1], m[1] + 1]);
  }
  const out: number[][] = [];
  for (const [ii, [a, b]] of ranges) {
    const it = pt.items[ii];
    const [A, B, C, D, E, F] = it.m;
    const sx = Math.hypot(A, B) || 1;
    const ux = A / sx, uy = B / sx;
    const fh = Math.hypot(C, D) || sx;
    const vx = fh ? C / fh : -uy, vy = fh ? D / fh : ux;
    // Glyph widths vary; estimate offsets from a proportional font's metrics.
    const total = measureCtx.measureText(it.str).width || 1;
    const x0 = (measureCtx.measureText(it.str.slice(0, a)).width / total) * it.width;
    const x1 = (measureCtx.measureText(it.str.slice(0, b)).width / total) * it.width;
    const lo = -0.22 * fh, hi = 0.88 * fh;
    const pt0 = (x: number, y: number) => [E + ux * x + vx * y, F + uy * x + vy * y];
    out.push([...pt0(x0, lo), ...pt0(x1, lo), ...pt0(x1, hi), ...pt0(x0, hi)]);
  }
  return out;
}
