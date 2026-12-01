import styles from './styles.css';
import type { Annotation, ToWebview, ViewState, SignatureInfo, MarkupAnn } from '../src/shared/model';
import { store, post } from './store';
import { Viewer, ZoomMode } from './viewer';
import { renderAnnotation, renderHighlightFill, renderSelection, renderTempRect, rgbToHex } from './render';
import { Interaction, Tool, MARKUP_TOOLS, ToolStyle } from './tools';
import { Sidebar, h } from './sidebar';
import { signaturePad, signDialog, setCertificate, SignDialogValues } from './dialogs';
import { icons } from './icons';
import { setLocale, t, Key } from './i18n';

const styleEl = document.createElement('style');
styleEl.textContent = styles;
document.head.appendChild(styleEl);
setLocale(window.INKSEAL_BOOT?.locale ?? 'pt');

const app = document.getElementById('app')!;
const toolbar = h('div', { class: 'toolbar', role: 'toolbar' });
const banner = h('div', { class: 'banner', hidden: true });
const main = h('div', { class: 'main' });
const toasts = h('div', { class: 'toasts', 'aria-live': 'polite' });
const hintBar = h('div', { class: 'hint-bar', hidden: true });
app.append(toolbar, banner, main, toasts);

const viewerWrap = h('div', { class: 'viewer-wrap' });
main.append(viewerWrap);
const viewer = new Viewer(viewerWrap);
viewerWrap.append(hintBar);
const loading = h('div', { class: 'loading' }, h('i', { class: 'codicon codicon-loading codicon-modifier-spin' }), ' ', t('loading'));
viewerWrap.append(loading);

let sidebarOpen = true;
let currentPage = 0;
let pendingSignatureImage: (data: string) => void = () => {};

const sidebar = new Sidebar(store, {
  reveal: (a) => viewer.scrollToPage(a.page, a.rect),
  revealSignature: (s: SignatureInfo) => {
    if (s.page !== null) viewer.scrollToPage(s.page, s.rect ?? undefined);
  },
  signDocument: () => beginCertificateSigning(),
});
main.append(sidebar.el);

const interaction = new Interaction(viewer, store, {
  render: () => renderAll(),
  onToolChange: () => renderToolbar(),
  focusComment: (id) => {
    setSidebar(true);
    sidebar.focusComment(id);
  },
  openSignaturePad: () =>
    signaturePad(
      store,
      (png) => interaction.startPlacement(png, 'image/png', true),
      () => interaction.setTool('select'),
      { set: (cb) => (pendingSignatureImage = cb) },
    ),
  onSignRect: (page, rect) => {
    hintBar.hidden = true;
    if (!rect) return;
    openSignDialog({ visible: true, page, rect });
  },
  toast,
});

// ---------- rendering ----------

function renderAll() {
  const view = store.view();
  const byPage = new Map<number, Annotation[]>();
  for (const a of view) {
    const list = byPage.get(a.page) ?? [];
    list.push(a);
    byPage.set(a.page, list);
  }
  const editingId = interaction.editingId;
  const opts = { selectedId: store.selectedId, editingId, zoom: viewer.zoom, onEditorReady: interaction.onEditorReady };
  for (const p of viewer.pages) {
    const anns = byPage.get(p.index) ?? [];
    // Keep a live text editor node so typing isn't interrupted by re-renders.
    const live = editingId ? p.g.querySelector(`[data-id="${CSS.escape(editingId)}"]`) : null;
    const liveOk = !!live?.querySelector('.ft-text.editing');
    const nodes = anns.map((a) => (live && liveOk && a.id === editingId ? live : renderAnnotation(a, opts)));
    p.g.replaceChildren(...nodes);
    p.hlG.replaceChildren(...anns.map(renderHighlightFill).filter((x): x is SVGGElement => !!x));
    p.overlay.replaceChildren();
    if (store.selectedId && !editingId) {
      const sel = anns.find((a) => a.id === store.selectedId);
      if (sel) renderSelection(viewer, p, sel);
    }
    if (interaction.tempRect?.page === p.index) renderTempRect(p, interaction.tempRect.rect, interaction.tempRect.cls);
  }
}

store.on(() => {
  renderAll();
  renderToolbar();
});
viewer.onLayout = () => renderAll();
viewer.onPageChange = (i) => {
  currentPage = i;
  updatePageInput();
  saveView();
};

// ---------- toolbar ----------

const TOOL_GROUPS: Tool[][] = [
  ['select', 'hand'],
  ['highlight', 'underline', 'strikeout', 'squiggly'],
  ['note', 'freetext'],
  ['ink', 'square', 'circle', 'line', 'arrow'],
  ['image', 'signature'],
];

const pageInput = h('input', { class: 'page-input', type: 'text', inputmode: 'numeric', 'aria-label': t('page') }) as HTMLInputElement;
const pageTotal = h('span', { class: 'page-total' });
pageInput.addEventListener('change', () => {
  const n = parseInt(pageInput.value, 10);
  if (n >= 1 && n <= viewer.pages.length) viewer.scrollToPage(n - 1);
  else updatePageInput();
});
function updatePageInput() {
  if (document.activeElement !== pageInput) pageInput.value = String(currentPage + 1);
  pageTotal.textContent = `/ ${viewer.pages.length}`;
}

const zoomSelect = h('select', { class: 'zoom-select', title: 'Zoom' }) as HTMLSelectElement;
zoomSelect.addEventListener('change', () => {
  const v = zoomSelect.value;
  setZoom(v === 'fit-width' || v === 'fit-page' ? v : parseFloat(v));
});
function setZoom(z: ZoomMode) {
  viewer.applyZoom(z);
  renderZoom();
  saveView();
}
function renderZoom() {
  const presets = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
  const cur = viewer.zoom;
  const opts: [string, string][] = [['fit-width', t('fitWidth')], ['fit-page', t('fitPage')], ...presets.map((p) => [String(p), `${Math.round(p * 100)}%`] as [string, string])];
  const selected = typeof viewer.zoomMode === 'string' ? viewer.zoomMode : String(viewer.zoomMode);
  if (typeof viewer.zoomMode === 'number' && !presets.includes(viewer.zoomMode)) opts.push([selected, `${Math.round(cur * 100)}%`]);
  zoomSelect.replaceChildren(...opts.map(([v, l]) => h('option', { value: v, selected: v === selected }, l)));
}
function zoomStep(dir: 1 | -1) {
  const steps = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8];
  const z = viewer.zoom;
  const next = dir > 0 ? steps.find((s) => s > z + 0.01) ?? 8 : [...steps].reverse().find((s) => s < z - 0.01) ?? 0.25;
  setZoom(next);
}

viewer.scroller.addEventListener(
  'wheel',
  (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.01);
    setZoom(Math.min(8, Math.max(0.1, viewer.zoom * factor)));
  },
  { passive: false },
);

function toolButton(tool: Tool): HTMLButtonElement {
  const b = h('button', {
    class: `tool-btn ${interaction.tool === tool ? 'active' : ''}`,
    title: t(tool as Key),
    'aria-label': t(tool as Key),
    'aria-pressed': interaction.tool === tool ? 'true' : 'false',
    html: icons[tool],
    onclick: () => interaction.setTool(tool),
  });
  if (store.settings.readOnly && tool !== 'select' && tool !== 'hand') b.disabled = true;
  return b as HTMLButtonElement;
}

function styleContext(): { kind: string; style: ToolStyle; fromSelection: boolean } | null {
  const sel = store.selectedId ? store.get(store.selectedId) : undefined;
  if (sel && interaction.tool === 'select') {
    const s: ToolStyle = {
      color: rgbToHex(sel.color),
      opacity: sel.opacity,
      width: 'width' in sel ? (sel as any).width : 1,
      fontSize: sel.type === 'freetext' ? sel.fontSize : 12,
      fill: 'fill' in sel && (sel as any).fill ? rgbToHex((sel as any).fill) : null,
    };
    return { kind: sel.type, style: s, fromSelection: true };
  }
  const tool = interaction.tool;
  if (tool === 'select' || tool === 'hand' || tool === 'image' || tool === 'signature') return null;
  return { kind: tool === 'arrow' ? 'line' : tool, style: interaction.style(tool), fromSelection: false };
}

function setStyle(patch: Partial<ToolStyle>) {
  const ctx = styleContext();
  if (!ctx) return;
  if (ctx.fromSelection) interaction.applyStyleToSelection(patch);
  else Object.assign(interaction.style(), patch);
  renderToolbar();
}

function renderStyleGroup(): HTMLElement | null {
  const ctx = styleContext();
  if (!ctx || ctx.kind === 'image') return null;
  const { kind, style } = ctx;
  const g = h('div', { class: 'group style-group' });
  const colors = store.settings.colors.length ? store.settings.colors : ['#FFD43B', '#69DB7C', '#74C0FC', '#F783AC', '#FF6B6B', '#000000'];
  for (const c of colors) {
    const b = h('button', { class: `swatch ${c.toLowerCase() === style.color.toLowerCase() ? 'active' : ''}`, title: c, onclick: () => setStyle({ color: c }) });
    (b as HTMLElement).style.background = c;
    g.append(b);
  }
  const picker = h('input', { type: 'color', class: 'color-input', title: t('color'), value: style.color.slice(0, 7) }) as HTMLInputElement;
  picker.addEventListener('change', () => setStyle({ color: picker.value }));
  g.append(picker);

  if (['ink', 'square', 'circle', 'line'].includes(kind)) {
    const w = h('select', { class: 'mini-select', title: t('width') }, ...[0.5, 1, 1.5, 2, 3, 4, 6, 8, 12].map((v) => h('option', { value: v, selected: v === style.width }, `${v} pt`))) as HTMLSelectElement;
    w.addEventListener('change', () => setStyle({ width: parseFloat(w.value) }));
    g.append(w);
  }
  if (kind === 'freetext') {
    const f = h('select', { class: 'mini-select', title: t('fontSize') }, ...[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48].map((v) => h('option', { value: v, selected: v === style.fontSize }, `${v} pt`))) as HTMLSelectElement;
    f.addEventListener('change', () => setStyle({ fontSize: parseFloat(f.value) }));
    g.append(f);
  }
  if (['square', 'circle', 'freetext'].includes(kind)) {
    const fill = h('button', { class: `tool-btn small ${style.fill ? 'active' : ''}`, title: style.fill ? t('noFill') : t('fill'), html: '<i class="codicon codicon-paintcan"></i>', onclick: () => setStyle({ fill: style.fill ? null : kind === 'freetext' ? '#FFF9DB' : style.color }) });
    g.append(fill);
  }
  if (['highlight', 'ink', 'square', 'circle', 'line', 'freetext', 'underline', 'strikeout', 'squiggly'].includes(kind)) {
    const o = h('input', { type: 'range', min: 0.1, max: 1, step: 0.05, value: style.opacity, class: 'opacity', title: `${t('opacity')} ${Math.round(style.opacity * 100)}%` }) as HTMLInputElement;
    o.addEventListener('change', () => setStyle({ opacity: parseFloat(o.value) }));
    g.append(o);
  }
  if (ctx.fromSelection && !store.settings.readOnly) {
    g.append(
      h('button', { class: 'tool-btn small', title: t('comment'), html: '<i class="codicon codicon-comment"></i>', onclick: () => { setSidebar(true); sidebar.focusComment(store.selectedId!); } }),
      h('button', { class: 'tool-btn small danger', title: t('delete'), html: '<i class="codicon codicon-trash"></i>', onclick: () => store.selectedId && store.remove(store.selectedId) }),
    );
  }
  return g;
}

function renderToolbar() {
  const groups = TOOL_GROUPS.map((grp) => h('div', { class: 'group' }, ...grp.map(toolButton)));
  const style = renderStyleGroup();
  const right = h('div', { class: 'group right' },
    h('button', { class: 'tool-btn', title: t('zoomOut'), html: '<i class="codicon codicon-zoom-out"></i>', onclick: () => zoomStep(-1) }),
    zoomSelect,
    h('button', { class: 'tool-btn', title: t('zoomIn'), html: '<i class="codicon codicon-zoom-in"></i>', onclick: () => zoomStep(1) }),
    h('span', { class: 'sep' }),
    h('button', { class: 'tool-btn', title: t('prevPage'), html: '<i class="codicon codicon-chevron-up"></i>', onclick: () => viewer.scrollToPage(Math.max(0, currentPage - 1)) }),
    pageInput,
    pageTotal,
    h('button', { class: 'tool-btn', title: t('nextPage'), html: '<i class="codicon codicon-chevron-down"></i>', onclick: () => viewer.scrollToPage(Math.min(viewer.pages.length - 1, currentPage + 1)) }),
    h('span', { class: 'sep' }),
    h('button', { class: `tool-btn ${sidebarOpen && sidebar.currentTab === 'info' ? 'active' : ''}`, title: t('docInfo'), html: '<i class="codicon codicon-info"></i>', onclick: () => { const showing = sidebarOpen && sidebar.currentTab === 'info'; if (showing) setSidebar(false); else { sidebar.setTab('info'); setSidebar(true); } } }),
    h('button', { class: `tool-btn ${sidebarOpen ? 'active' : ''}`, title: t('sidebar'), html: '<i class="codicon codicon-layout-sidebar-right"></i>', onclick: () => setSidebar(!sidebarOpen) }),
    store.settings.readOnly ? null : h('button', { class: 'sign-btn', title: t('certSign'), onclick: () => beginCertificateSigning() }, h('span', { class: 'btn-icon', html: icons.seal }), h('span', { class: 'label' }, t('certSign').split(' ')[0])),
  );
  toolbar.replaceChildren(...groups, ...(style ? [style] : []), right);
  updatePageInput();
  renderZoom();
}

function setSidebar(open: boolean) {
  sidebarOpen = open;
  sidebar.el.hidden = !open;
  renderToolbar();
  if (typeof viewer.zoomMode !== 'number') requestAnimationFrame(() => viewer.applyZoom(viewer.zoomMode));
}

// ---------- signing ----------

function beginCertificateSigning() {
  if (store.settings.readOnly) return;
  interaction.startSignPlacement();
  hintBar.hidden = false;
  hintBar.replaceChildren(
    h('span', { class: 'btn-icon', html: icons.seal }),
    h('span', {}, t('signPlaceHint')),
    h('button', { class: 'secondary-btn', onclick: () => { interaction.cancelModes(); hintBar.hidden = true; openSignDialog({ visible: false, page: currentPage, rect: [0, 0, 0, 0] }); } }, t('invisible')),
    h('button', { class: 'secondary-btn', onclick: () => { interaction.cancelModes(); hintBar.hidden = true; } }, t('cancel')),
  );
}

let busy: HTMLElement | null = null;
type Placement = { visible: boolean; page: number; rect: [number, number, number, number] };
let lastSign: { placement: Placement; values: SignDialogValues } | null = null;

function openSignDialog(placement: Placement, prev?: Partial<SignDialogValues> & { error?: string }) {
  signDialog(store, placement.visible, (values) => requestSign(placement, values), prev);
}

function requestSign(placement: Placement, values: SignDialogValues) {
  lastSign = { placement, values: { ...values, password: '' } };
  busy = h('div', { class: 'busy' }, h('i', { class: 'codicon codicon-loading codicon-modifier-spin' }));
  document.body.append(busy);
  post({ type: 'sign', request: { ...placement, ...values } });
}

// ---------- banners / toasts ----------

let bannerDismissed = false;
function updateBanner(info: { signatures: SignatureInfo[] }) {
  const ro = store.settings.readOnly;
  const text = ro ? t('readOnly') : info.signatures.length && !bannerDismissed ? t('signedWarning') : '';
  banner.hidden = !text;
  if (text) {
    banner.replaceChildren(
      h('i', { class: `codicon ${ro ? 'codicon-lock' : 'codicon-workspace-trusted'}` }),
      h('span', {}, text),
      ...(ro ? [] : [h('button', { class: 'icon-btn', title: t('cancel'), onclick: () => { bannerDismissed = true; banner.hidden = true; } }, h('i', { class: 'codicon codicon-close' }))]),
    );
  }
}

function toast(text: string, kind: 'info' | 'error' = 'info') {
  const el = h('div', { class: `toast ${kind}` }, text);
  toasts.append(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3800);
}

// ---------- view state ----------

let saveTimer = 0;
function viewState(): ViewState {
  return { page: currentPage, zoom: viewer.zoomMode, scrollTop: viewer.scroller.scrollTop };
}
function saveView() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => store.saveViewState(viewState()), 300);
}
viewer.scroller.addEventListener('scroll', saveView, { passive: true });

/** Fills `quote` for imported text markups from the page text under their quads. */
async function fillQuotes(anns: Annotation[]) {
  const pages = new Set(anns.filter((a) => MARKUP_TOOLS.includes(a.type as Tool) && !a.quote).map((a) => a.page));
  for (const pi of pages) {
    const items = await viewer.pageText(pi);
    for (const a of anns) {
      if (a.page !== pi || a.quote || !MARKUP_TOOLS.includes(a.type as Tool)) continue;
      const q = (a as MarkupAnn).quads;
      const parts: string[] = [];
      for (const it of items) {
        const cy = (it.rect[1] + it.rect[3]) / 2;
        for (let i = 0; i + 7 < q.length; i += 8) {
          const xs = [q[i], q[i + 2], q[i + 4], q[i + 6]], ys = [q[i + 1], q[i + 3], q[i + 5], q[i + 7]];
          const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
          if (cy < y1 || cy > y2 || it.rect[2] < x1 || it.rect[0] > x2) continue;
          // Approximate the selected substring by horizontal overlap.
          const len = it.str.length;
          const w = it.rect[2] - it.rect[0] || 1;
          const s = Math.max(0, Math.floor(((x1 - it.rect[0]) / w) * len));
          const e = Math.min(len, Math.ceil(((x2 - it.rect[0]) / w) * len));
          if (e > s) parts.push(it.str.slice(s, e));
          break;
        }
      }
      if (parts.length) a.quote = parts.join(' ').replace(/\s+/g, ' ').trim();
    }
  }
  sidebar.renderList();
}

// ---------- messages ----------

/** Accepts the PDF bytes in any shape a host may send them. */
function toBytes(d: any): Uint8Array {
  if (d instanceof Uint8Array) return d;
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
  if (d && d.type === 'Buffer' && Array.isArray(d.data)) return Uint8Array.from(d.data);
  if (Array.isArray(d)) return Uint8Array.from(d);
  if (d && typeof d === 'object') return Uint8Array.from(Object.values(d) as number[]);
  throw new Error('Invalid PDF data');
}

window.addEventListener('message', async (ev: MessageEvent<ToWebview>) => {
  const m = ev.data;
  switch (m.type) {
    case 'load': {
      setLocale(m.settings.locale);
      store.settings = m.settings;
      const prev: ViewState | null = m.restoreView ?? store.viewState();
      interaction.cancelModes();
      store.load(m.annotations, m.metadata);
      sidebar.setSignatures(m.info.signatures);
      sidebar.setProperties(m.info.properties ?? null);
      updateBanner(m.info);
      loading.hidden = false;
      try {
        if (prev?.zoom) viewer.zoomMode = prev.zoom;
        await viewer.open(toBytes(m.pdf));
        loading.hidden = true;
        renderToolbar();
        renderAll();
        if (prev) {
          viewer.scroller.scrollTop = prev.scrollTop;
          currentPage = prev.page;
        }
        updatePageInput();
        fillQuotes(store.annotations);
      } catch (e: any) {
        loading.replaceChildren(h('i', { class: 'codicon codicon-error' }), ' ', e?.name === 'PasswordException' ? t('password') : String(e?.message ?? e));
        post({ type: 'error', text: String(e?.message ?? e) });
      }
      if (busy) {
        busy.remove();
        busy = null;
      }
      break;
    }
    case 'undo':
      interaction.finishEditing();
      store.undo();
      break;
    case 'redo':
      store.redo();
      break;
    case 'getModel': {
      interaction.finishEditing();
      (document.activeElement as HTMLElement | null)?.blur?.();
      post({ type: 'model', requestId: m.requestId, annotations: store.annotations, metadata: store.metadata, view: viewState() });
      break;
    }
    case 'savedSignatures':
      store.savedSignatures = m.images;
      break;
    case 'settings':
      store.settings = m.settings;
      renderToolbar();
      break;
    case 'startSignPlacement':
      beginCertificateSigning();
      break;
    case 'toast':
      toast(m.text, m.kind);
      break;
    case 'imagePicked':
      if (m.purpose === 'signature') pendingSignatureImage(m.data);
      else interaction.startPlacement(m.data, m.mime, false);
      break;
    case 'info':
      sidebar.setSignatures(m.info.signatures);
      sidebar.setProperties(m.info.properties ?? null);
      break;
    case 'certificate':
      setCertificate(m.path, m.name);
      break;
    case 'signDone':
      if (!m.ok && m.error && lastSign) openSignDialog(lastSign.placement, { ...lastSign.values, error: m.error });
      if (busy && !m.ok) {
        busy.remove();
        busy = null;
      }
      break;
  }
});

renderToolbar();
document.body.dataset.tool = 'select';
post({ type: 'ready' });
