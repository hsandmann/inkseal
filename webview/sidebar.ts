import type { Annotation, ReviewState, SignatureInfo } from '../src/shared/model';
import { newId } from '../src/shared/model';
import { Store } from './store';
import { css } from './render';
import { lang, t, Key } from './i18n';
import { icons } from './icons';

const STATES: ReviewState[] = ['None', 'Accepted', 'Rejected', 'Cancelled', 'Completed'];

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...children: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c) e.append(c as Node | string);
  return e;
}

function relTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime()) || d.getTime() < 86400000) return '';
  const diff = (Date.now() - d.getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(lang === 'pt' ? 'pt-BR' : 'en', { numeric: 'auto' });
  if (diff < 60) return rtf.format(-Math.round(diff), 'second');
  if (diff < 3600) return rtf.format(-Math.round(diff / 60), 'minute');
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), 'hour');
  if (diff < 86400 * 7) return rtf.format(-Math.round(diff / 86400), 'day');
  return d.toLocaleDateString(lang === 'pt' ? 'pt-BR' : 'en');
}

function typeLabel(a: Annotation): string {
  if (a.type === 'image' && a.signature) return t('type.signature');
  return t(`type.${a.type}` as Key);
}

function typeIcon(a: Annotation): string {
  if (a.type === 'image' && a.signature) return icons.signature;
  if (a.type === 'line') return (a as any).arrowEnd ? icons.arrow : icons.line;
  return icons[a.type] ?? icons.note;
}

export interface SidebarHooks {
  reveal(a: Annotation): void;
  revealSignature(s: SignatureInfo): void;
  signDocument(): void;
}

export class Sidebar {
  readonly el: HTMLElement;
  private tab: 'comments' | 'signatures' = 'comments';
  private listEl: HTMLElement;
  private sigEl: HTMLElement;
  private filterText = '';
  private filterStatus: ReviewState | 'all' = 'all';
  private tabsEl: HTMLElement;
  private filterBar: HTMLElement;
  signatures: SignatureInfo[] = [];
  private focusRequest: string | null = null;
  private drafts = new Map<string, string>();

  constructor(private store: Store, private hooks: SidebarHooks) {
    this.el = h('aside', { class: 'sidebar' });
    this.tabsEl = h('div', { class: 'tabs', role: 'tablist' });
    this.filterBar = h('div', { class: 'filter-bar' });
    const search = h('input', { type: 'search', placeholder: t('filter'), oninput: (e: Event) => { this.filterText = (e.target as HTMLInputElement).value.toLowerCase(); this.renderList(); } });
    const status = h('select', { title: t('status'), onchange: (e: Event) => { this.filterStatus = (e.target as HTMLSelectElement).value as any; this.renderList(); } },
      h('option', { value: 'all' }, t('allStatuses')), ...STATES.map((s) => h('option', { value: s }, t(`status.${s}` as Key))));
    this.filterBar.append(search, status);
    this.listEl = h('div', { class: 'list' });
    this.sigEl = h('div', { class: 'list sig-list' });
    this.el.append(this.tabsEl, this.filterBar, this.listEl, this.sigEl);
    this.renderTabs();
    store.on(() => this.renderList());
  }

  private renderTabs() {
    const count = this.store.annotations.length;
    this.tabsEl.replaceChildren(
      h('button', { class: `tab ${this.tab === 'comments' ? 'active' : ''}`, role: 'tab', onclick: () => this.setTab('comments') }, `${t('comments')}`, h('span', { class: 'badge' }, String(count))),
      h('button', { class: `tab ${this.tab === 'signatures' ? 'active' : ''}`, role: 'tab', onclick: () => this.setTab('signatures') }, `${t('signatures')}`, h('span', { class: `badge ${this.signatures.some((s) => !s.intact) ? 'bad' : ''}` }, String(this.signatures.length))),
    );
    this.listEl.hidden = this.tab !== 'comments';
    this.filterBar.hidden = this.tab !== 'comments';
    this.sigEl.hidden = this.tab !== 'signatures';
  }

  setTab(tab: 'comments' | 'signatures') {
    this.tab = tab;
    this.renderTabs();
    if (tab === 'signatures') this.renderSignatures();
  }

  setSignatures(s: SignatureInfo[]) {
    this.signatures = s;
    this.renderTabs();
    this.renderSignatures();
  }

  focusComment(id: string) {
    this.focusRequest = id;
    this.setTab('comments');
    this.store.select(id);
    this.renderList();
  }

  private rendering = false;
  private renderAgain = false;

  renderList() {
    // Removing a focused textarea fires blur, which commits and re-renders: run that render afterwards.
    if (this.rendering) {
      this.renderAgain = true;
      return;
    }
    this.rendering = true;
    try {
      this.renderListNow();
    } finally {
      this.rendering = false;
    }
    if (this.renderAgain) {
      this.renderAgain = false;
      this.renderList();
    }
  }

  private renderListNow() {
    this.renderTabs();
    const anns = this.store.annotations
      .slice()
      .sort((a, b) => a.page - b.page || b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0])
      .filter((a) => {
        const st = a.statuses.length ? a.statuses[a.statuses.length - 1].state : 'None';
        if (this.filterStatus !== 'all' && st !== this.filterStatus) return false;
        if (!this.filterText) return true;
        const hay = [a.author, a.contents, a.quote ?? '', a.type === 'freetext' ? a.text : '', ...a.replies.map((r) => `${r.author} ${r.contents}`)].join(' ').toLowerCase();
        return hay.includes(this.filterText);
      });
    // Keep focus/scroll of an active textarea while re-rendering.
    const active = document.activeElement as HTMLElement | null;
    const activeKey = active?.dataset?.key;
    const scroll = this.listEl.scrollTop;
    this.listEl.replaceChildren();
    if (!anns.length) {
      this.listEl.append(h('div', { class: 'empty' }, t('noComments')));
      return;
    }
    let page = -1;
    for (const a of anns) {
      if (a.page !== page) {
        page = a.page;
        this.listEl.append(h('div', { class: 'page-sep' }, `${t('page')} ${page + 1}`));
      }
      this.listEl.append(this.card(a));
    }
    this.listEl.scrollTop = scroll;
    if (activeKey) {
      const again = this.listEl.querySelector<HTMLElement>(`[data-key="${CSS.escape(activeKey)}"]`);
      again?.focus();
    }
    if (this.focusRequest) {
      const id = this.focusRequest;
      this.focusRequest = null;
      const card = this.listEl.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
      card?.scrollIntoView({ block: 'nearest' });
      card?.querySelector<HTMLTextAreaElement>('textarea.comment-input')?.focus();
    }
  }

  private card(a: Annotation): HTMLElement {
    const selected = this.store.selectedId === a.id;
    const ro = this.store.settings.readOnly;
    const st = a.statuses.length ? a.statuses[a.statuses.length - 1] : null;
    const card = h('div', { class: `card ${selected ? 'selected' : ''}`, 'data-card': a.id });
    card.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('textarea, input, select, button')) return;
      this.store.select(a.id);
      this.hooks.reveal(a);
    });

    const swatch = h('span', { class: 'type-icon', html: typeIcon(a) });
    (swatch as HTMLElement).style.color = css(a.color);
    const head = h('div', { class: 'card-head' },
      swatch,
      h('span', { class: 'author' }, a.author || '—'),
      h('span', { class: 'meta' }, `${typeLabel(a)} · ${relTime(a.date)}`),
      st && st.state !== 'None' ? h('span', { class: `status status-${st.state}`, title: `${st.author} · ${relTime(st.date)}` }, t(`status.${st.state}` as Key)) : null,
    );
    card.append(head);
    if (a.quote) card.append(h('blockquote', {}, a.quote.length > 220 ? a.quote.slice(0, 220) + '…' : a.quote));
    if (a.type === 'freetext' && a.text) card.append(h('div', { class: 'ft-preview' }, a.text));

    if (!selected) {
      if (a.contents) card.append(h('div', { class: 'body' }, a.contents));
      if (a.replies.length) card.append(h('div', { class: 'reply-count', html: `<i class="codicon codicon-comment-discussion"></i> ${a.replies.length}` }));
      return card;
    }

    // Expanded editor
    if (a.type !== 'freetext') {
      const ta = h('textarea', { class: 'comment-input', rows: 2, placeholder: t('addComment'), 'data-key': `c:${a.id}`, disabled: ro });
      ta.value = this.drafts.get(`c:${a.id}`) ?? a.contents;
      autoGrow(ta);
      ta.addEventListener('input', () => {
        this.drafts.set(`c:${a.id}`, ta.value);
        autoGrow(ta);
      });
      const commit = () => {
        this.drafts.delete(`c:${a.id}`);
        if (ta.value !== a.contents) this.store.update(a.id, (x) => ({ ...x, contents: ta.value, date: new Date().toISOString() }), 'Edit comment');
      };
      ta.addEventListener('blur', commit);
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          ta.blur();
        }
      });
      card.append(ta);
    }

    for (const r of a.replies) {
      card.append(h('div', { class: 'reply' },
        h('div', { class: 'reply-head' }, h('span', { class: 'author' }, r.author || '—'), h('span', { class: 'meta' }, relTime(r.date)),
          ro ? null : h('button', { class: 'icon-btn small', title: t('delete'), onclick: () => this.store.update(a.id, (x) => ({ ...x, replies: x.replies.filter((y) => y.id !== r.id) }), 'Delete reply') }, h('i', { class: 'codicon codicon-trash' }))),
        h('div', { class: 'body' }, r.contents)));
    }

    if (!ro) {
      const replyKey = `r:${a.id}`;
      const reply = h('textarea', { class: 'reply-input', rows: 1, placeholder: t('reply'), 'data-key': replyKey });
      reply.value = this.drafts.get(replyKey) ?? '';
      reply.addEventListener('input', () => {
        this.drafts.set(replyKey, reply.value);
        autoGrow(reply);
      });
      const send = () => {
        const text = reply.value.trim();
        if (!text) return;
        this.drafts.delete(replyKey);
        this.store.update(a.id, (x) => ({ ...x, replies: [...x.replies, { id: newId(), author: this.store.settings.author, date: new Date().toISOString(), contents: text }] }), 'Reply');
      };
      reply.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          send();
        }
      });
      const statusSel = h('select', { class: 'status-select', title: t('setStatus') },
        ...STATES.map((s) => h('option', { value: s, selected: (st?.state ?? 'None') === s }, t(`status.${s}` as Key))));
      statusSel.addEventListener('change', () => {
        const state = statusSel.value as ReviewState;
        this.store.update(a.id, (x) => ({ ...x, statuses: [...x.statuses, { id: newId(), state, author: this.store.settings.author, date: new Date().toISOString() }] }), 'Set status');
      });
      card.append(
        h('div', { class: 'reply-row' }, reply, h('button', { class: 'icon-btn', title: t('send'), onclick: send }, h('i', { class: 'codicon codicon-send' }))),
        h('div', { class: 'card-actions' },
          h('label', { class: 'status-label' }, h('i', { class: 'codicon codicon-pass' }), statusSel),
          h('span', { class: 'spacer' }),
          h('button', { class: 'icon-btn danger', title: t('delete'), onclick: () => this.store.remove(a.id) }, h('i', { class: 'codicon codicon-trash' }))),
      );
    }
    return card;
  }

  renderSignatures() {
    const ro = this.store.settings.readOnly;
    this.sigEl.replaceChildren();
    if (!this.signatures.length) this.sigEl.append(h('div', { class: 'empty' }, t('noSignatures')));
    for (const s of this.signatures) {
      const ok = s.intact;
      const icon = h('i', { class: `codicon ${ok ? 'codicon-verified-filled' : 'codicon-error'} sig-icon ${ok ? 'ok' : 'bad'}` });
      const lines = [
        h('div', { class: 'sig-title' }, icon, h('span', {}, s.signer || s.field)),
        h('div', { class: `sig-state ${ok ? 'ok' : 'bad'}` }, ok ? t('sigIntact') : `${t('sigBroken')}${s.error ? `: ${s.error}` : ''}`),
        s.cpf ? h('div', { class: 'meta' }, `CPF ***.${s.cpf.slice(3, 6)}.${s.cpf.slice(6, 9)}-**`) : null,
        s.issuer ? h('div', { class: 'meta' }, `${t('issuer')}: ${s.issuer}`) : null,
        s.signedAt ? h('div', { class: 'meta' }, `${t('signedAt')}: ${new Date(s.signedAt).toLocaleString(lang === 'pt' ? 'pt-BR' : 'en')}`) : null,
        s.reason ? h('div', { class: 'meta' }, `${t('reason')}: ${s.reason}`) : null,
        s.location ? h('div', { class: 'meta' }, `${t('location')}: ${s.location}`) : null,
        h('div', { class: 'meta' }, s.coversWholeFile ? t('sigWhole') : t('sigPartial')),
        s.timestamped ? h('div', { class: 'meta' }, h('i', { class: 'codicon codicon-watch' }), ' ', t('sigTimestamp')) : null,
      ];
      const card = h('div', { class: 'card sig-card' }, ...lines);
      card.addEventListener('click', () => this.hooks.revealSignature(s));
      this.sigEl.append(card);
    }
    if (this.signatures.length) this.sigEl.append(h('div', { class: 'hint' }, t('sigCheckIti')));
    if (!ro) {
      this.sigEl.append(h('button', { class: 'primary-btn', onclick: () => this.hooks.signDocument() }, h('span', { class: 'btn-icon', html: icons.seal }), t('signDocument')));
    }
  }
}

function autoGrow(ta: HTMLTextAreaElement) {
  requestAnimationFrame(() => {
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(240, ta.scrollHeight + 2)}px`;
  });
}

export { h };
