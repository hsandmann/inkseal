import { h } from './sidebar';
import { t } from './i18n';
import { post, Store } from './store';
import { smoothPath } from '../src/shared/geometry';

export function modal(title: string, body: HTMLElement, buttons: HTMLElement[], onClose?: () => void): { close: () => void; root: HTMLElement } {
  const backdrop = h('div', { class: 'modal-backdrop' });
  const close = () => {
    backdrop.remove();
    window.removeEventListener('keydown', onKey, true);
    onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  window.addEventListener('keydown', onKey, true);
  const dlg = h('div', { class: 'modal', role: 'dialog', 'aria-label': title },
    h('div', { class: 'modal-head' }, h('span', {}, title), h('button', { class: 'icon-btn', title: t('cancel'), onclick: close }, h('i', { class: 'codicon codicon-close' }))),
    h('div', { class: 'modal-body' }, body),
    h('div', { class: 'modal-foot' }, ...buttons));
  backdrop.append(dlg);
  backdrop.addEventListener('pointerdown', (e) => {
    if (e.target === backdrop) close();
  });
  document.body.append(backdrop);
  return { close, root: dlg };
}

function btn(label: string, onclick: () => void, primary = false): HTMLButtonElement {
  return h('button', { class: primary ? 'primary-btn' : 'secondary-btn', onclick }, label);
}

/** Crops transparent margins and returns base64 PNG. */
function trimCanvas(c: HTMLCanvasElement, pad = 6): string | null {
  const ctx = c.getContext('2d')!;
  const { width, height } = c;
  const data = ctx.getImageData(0, 0, width, height).data;
  let x1 = width, y1 = height, x2 = -1, y2 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < x1) x1 = x;
        if (x > x2) x2 = x;
        if (y < y1) y1 = y;
        if (y > y2) y2 = y;
      }
    }
  }
  if (x2 < 0) return null;
  x1 = Math.max(0, x1 - pad); y1 = Math.max(0, y1 - pad);
  x2 = Math.min(width - 1, x2 + pad); y2 = Math.min(height - 1, y2 + pad);
  const out = document.createElement('canvas');
  out.width = x2 - x1 + 1;
  out.height = y2 - y1 + 1;
  out.getContext('2d')!.drawImage(c, x1, y1, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png').split(',')[1];
}

const INK_COLORS = ['#000000', '#1c3faa', '#0b6e4f'];
const FONTS = ['"Segoe Script"', '"Snell Roundhand"', '"Brush Script MT"', '"Lucida Handwriting"', '"Apple Chancery"', 'cursive'];

type SigTab = 'none' | 'saved' | 'draw' | 'type' | 'upload';
type PendingImage = { set: (cb: (data: string) => void) => void };

/**
 * The handwritten signature editor: draw, type, upload an image or pick a saved one. The signature pad
 * shows it in its own dialog; the certificate dialog embeds it with an extra "None" tab.
 */
function signatureEditor(
  store: Store,
  pendingImage: PendingImage,
  opts: {
    withNone: boolean;
    /** Signature already chosen (certificate dialog retry); it opens on the saved tab. */
    initial?: string | null;
    /** Pad dialog: clicking a saved signature uses it right away. Without it the click selects it. */
    onSavedPick?: (png: string) => void;
  },
) {
  let selected: string | null = opts.initial ?? null;
  let tab: SigTab = selected ? 'saved' : opts.withNone ? 'none' : store.savedSignatures.length ? 'saved' : 'draw';
  let inkColor = INK_COLORS[0];
  let save = true;
  const body = h('div', { class: 'sigpad' });
  const tabs = h('div', { class: 'seg' });
  const pane = h('div', { class: 'sigpad-pane' });
  body.append(tabs, pane);

  // draw
  const canvas = h('canvas', { class: 'sig-canvas' }) as HTMLCanvasElement;
  const SCALE = 3;
  canvas.width = 520 * SCALE;
  canvas.height = 180 * SCALE;
  const strokes: { color: string; pts: number[] }[] = [];
  let cur: { color: string; pts: number[] } | null = null;
  const redraw = () => {
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of strokes) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.6 * SCALE;
      const { start, segs, end } = smoothPath(s.pts);
      ctx.beginPath();
      ctx.moveTo(start[0], start[1]);
      if (!end) ctx.lineTo(start[0] + 0.1, start[1]);
      for (const { c, p } of segs) ctx.quadraticCurveTo(c[0], c[1], p[0], p[1]);
      if (end) ctx.lineTo(end[0], end[1]);
      ctx.stroke();
    }
  };
  const pos = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * canvas.width, ((e.clientY - r.top) / r.height) * canvas.height];
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    cur = { color: inkColor, pts: pos(e) };
    strokes.push(cur);
    redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!cur) return;
    for (const ev of (e as any).getCoalescedEvents?.() ?? [e]) cur.pts.push(...pos(ev));
    redraw();
  });
  canvas.addEventListener('pointerup', () => (cur = null));

  // type
  const nameInput = h('input', { type: 'text', class: 'text-input', placeholder: t('typeYourName'), value: store.settings.author }) as HTMLInputElement;
  let font = FONTS[0];
  const typedCanvas = h('canvas', { class: 'sig-canvas typed' }) as HTMLCanvasElement;
  typedCanvas.width = 520 * SCALE;
  typedCanvas.height = 140 * SCALE;
  const drawTyped = () => {
    const ctx = typedCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, typedCanvas.width, typedCanvas.height);
    ctx.fillStyle = inkColor;
    let size = 64 * SCALE;
    ctx.font = `${size}px ${font}`;
    while (ctx.measureText(nameInput.value).width > typedCanvas.width * 0.92 && size > 12) {
      size -= 2 * SCALE;
      ctx.font = `${size}px ${font}`;
    }
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(nameInput.value, typedCanvas.width / 2, typedCanvas.height / 2);
  };
  nameInput.addEventListener('input', drawTyped);
  const fontRow = h('div', { class: 'font-row' }, ...FONTS.map((f) => {
    const b = h('button', { class: 'font-btn', onclick: () => { font = f; drawTyped(); fontRow.querySelectorAll('.font-btn').forEach((x) => x.classList.remove('active')); b.classList.add('active'); } }, 'Abc');
    (b as HTMLElement).style.fontFamily = f;
    if (f === font) b.classList.add('active');
    return b;
  }));

  // upload
  let uploaded: string | null = null;
  let removeBg = true;
  const uploadPreview = h('canvas', { class: 'sig-canvas' }) as HTMLCanvasElement;
  const renderUpload = () => {
    if (!uploaded) return;
    const img = new Image();
    img.onload = () => {
      const maxW = 1400;
      const s = Math.min(1, maxW / img.naturalWidth);
      uploadPreview.width = Math.round(img.naturalWidth * s);
      uploadPreview.height = Math.round(img.naturalHeight * s);
      const ctx = uploadPreview.getContext('2d')!;
      ctx.clearRect(0, 0, uploadPreview.width, uploadPreview.height);
      ctx.drawImage(img, 0, 0, uploadPreview.width, uploadPreview.height);
      if (removeBg) {
        const d = ctx.getImageData(0, 0, uploadPreview.width, uploadPreview.height);
        for (let i = 0; i < d.data.length; i += 4) {
          const lum = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / 3;
          if (lum > 215) d.data[i + 3] = 0;
          else if (lum > 160) d.data[i + 3] = Math.round(d.data[i + 3] * ((215 - lum) / 55));
        }
        ctx.putImageData(d, 0, 0);
      }
    };
    img.src = `data:image/*;base64,${uploaded}`;
  };
  pendingImage.set((data) => {
    uploaded = data;
    tab = 'upload';
    render();
  });

  const colorRow = () => h('div', { class: 'ink-colors' }, ...INK_COLORS.map((c) => {
    const b = h('button', { class: `swatch ${c === inkColor ? 'active' : ''}`, title: c, onclick: () => { inkColor = c; for (const s of strokes) s.color = c; redraw(); drawTyped(); render(); } });
    (b as HTMLElement).style.background = c;
    return b;
  }));

  const tabKeys: SigTab[] = opts.withNone ? ['none', 'saved', 'draw', 'type', 'upload'] : ['draw', 'type', 'upload', 'saved'];
  const render = () => {
    tabs.replaceChildren(...tabKeys.map((k) => h('button', { class: `seg-btn ${tab === k ? 'active' : ''}`, onclick: () => { tab = k; render(); } }, t(k))));
    pane.replaceChildren();
    if (tab === 'none') {
      pane.append(h('div', { class: 'hint' }, t('noHandwrittenHint')));
    } else if (tab === 'draw') {
      pane.append(h('div', { class: 'sig-surface' }, canvas, h('div', { class: 'baseline' })), h('div', { class: 'row' }, colorRow(), h('span', { class: 'spacer' }), btn(t('clear'), () => { strokes.length = 0; redraw(); })));
    } else if (tab === 'type') {
      pane.append(nameInput, h('div', { class: 'sig-surface' }, typedCanvas), h('div', { class: 'row' }, colorRow(), h('span', { class: 'spacer' })), fontRow);
      drawTyped();
    } else if (tab === 'upload') {
      const cb = h('input', { type: 'checkbox', checked: removeBg }) as HTMLInputElement;
      cb.addEventListener('change', () => { removeBg = cb.checked; renderUpload(); });
      pane.append(h('div', { class: 'row' }, btn(t('chooseImage'), () => post({ type: 'pickImage', purpose: 'signature' })), h('label', { class: 'check' }, cb, t('removeBackground'))), ...(uploaded ? [h('div', { class: 'sig-surface checker' }, uploadPreview)] : []));
      if (uploaded) renderUpload();
    } else {
      // A chosen signature that is not in the saved list (made without "save for later") still shows.
      const list = selected && !store.savedSignatures.includes(selected) ? [selected, ...store.savedSignatures] : store.savedSignatures;
      if (!list.length) pane.append(h('div', { class: 'empty' }, t('noSaved')));
      const grid = h('div', { class: `saved-grid ${opts.withNone ? 'compact' : ''}` });
      list.forEach((s) => {
        const i = store.savedSignatures.indexOf(s);
        const item = h('div', { class: `saved-item ${!opts.onSavedPick && selected === s ? 'active' : ''}`, onclick: () => { if (opts.onSavedPick) opts.onSavedPick(s); else { selected = s; render(); } } },
          h('img', { src: `data:image/png;base64,${s}`, alt: '' }),
          ...(i < 0 ? [] : [h('button', { class: 'icon-btn small del', title: t('delete'), onclick: (e: Event) => { e.stopPropagation(); post({ type: 'deleteSignatureImage', index: i }); store.savedSignatures.splice(i, 1); if (selected === s) selected = null; render(); } }, h('i', { class: 'codicon codicon-trash' }))]));
        grid.append(item);
      });
      pane.append(grid);
    }
    saveRow.hidden = tab === 'saved' || tab === 'none';
  };

  const saveCb = h('input', { type: 'checkbox', checked: save }) as HTMLInputElement;
  saveCb.addEventListener('change', () => (save = saveCb.checked));
  const saveRow = h('label', { class: 'check save-row' }, saveCb, t('saveForLater'));
  body.append(saveRow);
  render();

  return {
    el: body,
    tab: () => tab,
    /**
     * The signature on the current tab as base64 PNG: null for "None" or when the tab is empty (nothing
     * drawn, typed, uploaded or selected). A new drawing, text or image is saved for later if asked.
     */
    result(): string | null {
      if (tab === 'saved') return selected;
      let png: string | null = null;
      if (tab === 'draw') png = trimCanvas(canvas);
      else if (tab === 'type') png = nameInput.value.trim() ? trimCanvas(typedCanvas) : null;
      else if (tab === 'upload') png = uploaded ? trimCanvas(uploadPreview, 2) : null;
      if (png && save) post({ type: 'saveSignatureImage', image: png });
      return png;
    },
    dispose: () => pendingImage.set(() => {}),
  };
}

export function signaturePad(store: Store, onPick: (png: string) => void, onCancel: () => void, pendingImage: PendingImage) {
  let picked = false;
  const pick = (png: string) => {
    picked = true;
    m.close();
    onPick(png);
  };
  const editor = signatureEditor(store, pendingImage, { withNone: false, onSavedPick: pick });
  const m = modal(t('sigPadTitle'), editor.el, [
    btn(t('cancel'), () => m.close()),
    btn(t('useSignature'), () => {
      const png = editor.result();
      if (png) pick(png);
    }, true),
  ], () => {
    editor.dispose();
    if (!picked) onCancel();
  });
}

export interface SignDialogValues {
  reason: string;
  location: string;
  image: string | null;
  password: string;
}

/** Certificate file chosen in the host, shown in the sign dialog. */
export const certificateState = { path: '', name: '', listeners: new Set<() => void>() };
export function setCertificate(path: string, name: string) {
  certificateState.path = path;
  certificateState.name = name;
  for (const l of certificateState.listeners) l();
}

export function signDialog(
  store: Store,
  visible: boolean,
  onSubmit: (o: SignDialogValues) => void,
  prev?: Partial<SignDialogValues> & { error?: string },
  pendingImage: PendingImage = { set: () => {} },
) {
  post({ type: 'getCertificate' });
  const reason = h('input', { type: 'text', class: 'text-input', value: prev?.reason ?? store.settings.signReason, placeholder: t('reason') }) as HTMLInputElement;
  const location = h('input', { type: 'text', class: 'text-input', value: prev?.location ?? store.settings.signLocation, placeholder: t('location') }) as HTMLInputElement;
  const password = h('input', { type: 'password', class: 'text-input', placeholder: t('certPassword'), autocomplete: 'off' }) as HTMLInputElement;

  const certName = h('span', { class: 'cert-name' });
  const certRow = h('div', { class: 'cert-row' },
    h('i', { class: 'codicon codicon-key' }),
    certName,
    h('button', { class: 'secondary-btn', onclick: () => post({ type: 'chooseCertificate' }) }, t('chooseCert')));
  const renderCert = () => {
    certName.textContent = certificateState.name || t('noCertChosen');
    certName.classList.toggle('missing', !certificateState.name);
    certName.title = certificateState.path;
  };
  renderCert();
  certificateState.listeners.add(renderCert);

  const editor = visible ? signatureEditor(store, pendingImage, { withNone: true, initial: prev?.image ?? null }) : null;
  const errorEl = h('div', { class: 'form-error', role: 'alert' }, prev?.error ?? '');
  errorEl.hidden = !prev?.error;

  const submit = () => {
    if (!certificateState.name) {
      errorEl.textContent = t('noCertChosen');
      errorEl.hidden = false;
      return;
    }
    const image = editor ? editor.result() : null;
    if (editor && !image && editor.tab() !== 'none') {
      errorEl.textContent = t('handwrittenMissing');
      errorEl.hidden = false;
      return;
    }
    m.close();
    onSubmit({ reason: reason.value.trim(), location: location.value.trim(), image, password: password.value });
  };
  password.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });

  const body = h('div', { class: 'form' },
    errorEl,
    h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('certificate')), certRow),
    h('label', {}, t('certPassword'), password),
    h('label', {}, t('reason'), reason),
    h('label', {}, t('location'), location),
    editor ? h('div', { class: 'field' }, h('div', { class: 'field-label' }, t('includeHandwritten')), editor.el) : h('div', { class: 'hint' }, t('invisibleHint')),
  );
  const m = modal(t('signDialogTitle'), body, [
    btn(t('cancel'), () => m.close()),
    btn(t('signNow'), submit, true),
  ], () => {
    certificateState.listeners.delete(renderCert);
    editor?.dispose();
  });
  setTimeout(() => password.focus(), 50);
}
