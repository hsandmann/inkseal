// Floating mini toolbar shown next to selected page text: highlight colors, underline, strikeout,
// squiggly, comment and copy. Same actions as the Touch Bar.
import type { QuickAction } from '../src/shared/model';
import type { Store } from './store';
import type { Viewer } from './viewer';
import { h } from './sidebar';
import { icons } from './icons';
import { t } from './i18n';

export interface SelectionBarHooks {
  /** Text selected on the pages, and no tool that marks text up by itself is active. */
  canShow(): boolean;
  run(action: QuickAction, color?: string): void;
}

const DEFAULT_COLORS = ['#FFD43B', '#69DB7C', '#74C0FC', '#F783AC', '#FF6B6B'];

export class SelectionBar {
  readonly el: HTMLDivElement;
  private pointerDown = false;
  private timer = 0;

  constructor(
    private parent: HTMLElement,
    private viewer: Viewer,
    private store: Store,
    private hooks: SelectionBarHooks,
  ) {
    this.el = h('div', { class: 'sel-bar', role: 'toolbar', 'aria-label': t('selectionTools'), hidden: true }) as HTMLDivElement;
    // Keep the text selection: clicks on the bar must not move focus or collapse it.
    this.el.addEventListener('pointerdown', (e) => e.preventDefault());
    this.el.addEventListener('mousedown', (e) => e.preventDefault());
    parent.append(this.el);

    document.addEventListener('pointerdown', (e) => {
      if (this.el.contains(e.target as Node)) return;
      this.pointerDown = true;
      this.hide();
    });
    document.addEventListener('pointerup', () => {
      this.pointerDown = false;
      this.schedule();
    });
    document.addEventListener('selectionchange', () => this.schedule());
    viewer.scroller.addEventListener('scroll', () => this.reposition(), { passive: true });
    window.addEventListener('resize', () => this.reposition());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.el.hidden) {
        this.hide();
        window.getSelection()?.removeAllRanges();
      }
    });
  }

  private schedule() {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.update(), 120);
  }

  private update() {
    if (this.pointerDown || !this.store.settings.selectionToolbar || !this.hooks.canShow()) {
      this.hide();
      return;
    }
    this.render();
    this.el.hidden = false;
    this.reposition();
  }

  hide() {
    this.el.hidden = true;
  }

  private render() {
    const ro = this.store.settings.readOnly;
    const colors = (this.store.settings.colors.length ? this.store.settings.colors : DEFAULT_COLORS).filter((c) => !/^#0{3}(0{3})?$/i.test(c)).slice(0, 6);
    const btn = (title: string, html: string, action: () => void, cls = 'tool-btn small') =>
      h('button', { class: cls, title, 'aria-label': title, html, onclick: (e: Event) => { e.stopPropagation(); action(); this.hide(); } });
    const kids: HTMLElement[] = [];
    if (!ro) {
      for (const c of colors) {
        const b = btn(`${t('highlight')} ${c}`, '', () => this.hooks.run('color', c), 'swatch');
        b.style.background = c;
        kids.push(b);
      }
      kids.push(
        h('span', { class: 'sep' }),
        btn(t('underline'), icons.underline, () => this.hooks.run('underline')),
        btn(t('strikeout'), icons.strikeout, () => this.hooks.run('strikeout')),
        btn(t('squiggly'), icons.squiggly, () => this.hooks.run('squiggly')),
        btn(t('comment'), '<i class="codicon codicon-comment"></i>', () => this.hooks.run('comment')),
        h('span', { class: 'sep' }),
      );
    }
    kids.push(btn(t('copy'), '<i class="codicon codicon-copy"></i>', () => this.copy()));
    this.el.replaceChildren(...kids);
  }

  private copy() {
    const text = window.getSelection()?.toString() ?? '';
    if (!text) return;
    // execCommand keeps working inside VS Code webviews, where clipboard permissions vary.
    if (!document.execCommand('copy')) navigator.clipboard?.writeText(text).catch(() => {});
  }

  /** Above the selection (below it when there is no room), clamped to the page view. */
  private reposition() {
    if (this.el.hidden) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return this.hide();
    const rects = [...sel.getRangeAt(0).getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
    if (!rects.length) return this.hide();
    const first = rects[0];
    const last = rects[rects.length - 1];
    const box = this.parent.getBoundingClientRect();
    const view = this.viewer.scroller.getBoundingClientRect();
    const bw = this.el.offsetWidth, bh = this.el.offsetHeight;
    let top = first.top - box.top - bh - 8;
    let anchorX = (first.left + first.right) / 2;
    if (first.top - bh - 8 < view.top) {
      top = last.bottom - box.top + 8;
      anchorX = (last.left + last.right) / 2;
    }
    if (top + box.top > view.bottom - bh || top + box.top < view.top - bh) return this.hide();
    const left = Math.max(8, Math.min(box.width - bw - 8, anchorX - box.left - bw / 2));
    this.el.style.left = `${left}px`;
    this.el.style.top = `${Math.max(4, top)}px`;
  }
}
