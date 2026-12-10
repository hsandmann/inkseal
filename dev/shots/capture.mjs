// Marketplace screenshots: drives headless Chrome over the DevTools protocol, sets up each scene in
// dev/shots/shot.html and saves PNGs to media/marketplace.
// Needs a static server at the repo root: python3 -m http.server 8765 --bind 127.0.0.1
// Run: node dev/shots/capture.mjs [scene ...]
import { spawn } from 'child_process';
import { mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://127.0.0.1:8765/dev/shots/shot.html';
const OUT = 'media/marketplace';
const PORT = 9333;
const W = 1440, H = 900, SCALE = 2;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const profile = join(tmpdir(), `inkseal-shots-${process.pid}`);
  const proc = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return { proc, profile, ws: page.webSocketDebuggerUrl };
    } catch {}
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    };
  }
  ready() {
    return new Promise((r) => (this.ws.onopen = r));
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async eval(fn, ...args) {
    const expression = `(${fn})(...${JSON.stringify(args)})`;
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async shot(name, clip) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64'));
    console.log('saved', `${OUT}/${name}.png`);
  }
  async mouse(type, x, y, extra = {}) {
    await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
  }
  async key(key, code, modifiers = 0, text) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, text });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers });
  }
  async type(text) {
    for (const ch of text) await this.send('Input.insertText', { text: ch });
  }
}

async function open(cdp, query) {
  await cdp.send('Page.navigate', { url: `${BASE}?${query}` });
  await cdp.eval(async () => {
    for (let i = 0; i < 100; i++) {
      if (document.querySelector('.page canvas') && document.querySelector('.loading')?.hidden) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('viewer did not load');
  });
  await showSidebar(cdp);
  await sleep(600);
}

/** The right panel starts closed; the store screenshots show it open. */
async function showSidebar(cdp) {
  await cdp.eval(() => {
    if (document.querySelector('.sidebar')?.hidden) document.querySelector('.codicon-layout-sidebar-right')?.closest('button')?.click();
  });
}

// ---- page helpers (run in the browser) ----

/** Selects `phrase` in the text layer of page `page` (0-based). Returns false if not found. */
function selectPhrase(page, phrase) {
  const spans = [...document.querySelectorAll(`.page[data-index="${page}"] .textLayer span`)];
  const full = spans.map((s) => s.textContent).join('');
  let at = full.indexOf(phrase);
  if (at < 0) return false;
  const point = (offset) => {
    for (const s of spans) {
      const n = s.textContent.length;
      if (offset <= n) return [s.firstChild, offset];
      offset -= n;
    }
  };
  const [sn, so] = point(at), [en, eo] = point(at + phrase.length);
  const r = document.createRange();
  r.setStart(sn, so);
  r.setEnd(en, eo);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  return true;
}

export { launch, Cdp, open, selectPhrase, sleep, OUT, W, H, SCALE };

// ---- scenes ----

const scenes = {};

async function main() {
  mkdirSync(OUT, { recursive: true });
  const want = process.argv.slice(2);
  const { proc, profile, ws } = await launch();
  const cdp = new Cdp(ws);
  await cdp.ready();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: false });
  try {
    for (const [name, fn] of Object.entries(scenes)) {
      if (want.length && !want.includes(name)) continue;
      await fn(cdp);
    }
  } finally {
    proc.kill();
    await sleep(300);
    rmSync(profile, { recursive: true, force: true });
  }
}


// ---- the review used by most scenes ----

const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const ALEX = 'Alex Morgan', PRIYA = 'Priya Shah', DIEGO = 'Diego Alvarez';
const MARKS = [
  ['LLaMA-13B outperforms GPT-3', 'color', '#FFD43B'],
  ['state-of-the-art models using publicly avail-able datasets exclusively,', 'color', '#FFD43B'],
  ['ultimately be cheaper at inference', 'color', '#69DB7C'],
  ['We train our models on trillions', 'underline', '#228BE6'],
  ['Chinchilla-70B and PaLM-540B', 'color', '#F783AC'],
];

async function waitLoad(cdp) {
  await sleep(300);
  await cdp.eval(async () => {
    for (let i = 0; i < 100; i++) {
      if (document.querySelector('.page canvas') && document.querySelector('.loading')?.hidden) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  });
  await showSidebar(cdp);
  await sleep(700);
}

/** PDF-space box of a phrase on page 0 (A4 width 595.276 pt, no rotation). */
async function phraseBox(cdp, phrase) {
  await cdp.eval(selectPhrase, 0, phrase);
  return cdp.eval(() => {
    const el = document.querySelector('.page[data-index="0"]').getBoundingClientRect();
    const k = el.width / 595.276;
    const rs = [...getSelection().getRangeAt(0).getClientRects()].filter((r) => r.width > 1);
    const x1 = Math.min(...rs.map((r) => r.left)), x2 = Math.max(...rs.map((r) => r.right));
    const y1 = Math.min(...rs.map((r) => r.top)), y2 = Math.max(...rs.map((r) => r.bottom));
    getSelection().removeAllRanges();
    return [(x1 - el.left) / k, 841.89 - (y2 - el.top) / k, (x2 - el.left) / k, 841.89 - (y1 - el.top) / k];
  });
}

async function buildReview(cdp) {
  for (const [phrase, action, color] of MARKS) {
    if (!(await cdp.eval(selectPhrase, 0, phrase))) throw new Error(`phrase not found: ${phrase}`);
    await cdp.eval((a, c) => window.postMessage({ type: 'quickAction', action: a, color: c }, '*'), action, color);
    await sleep(250);
  }
  const anns = await cdp.eval(async () => {
    window.postMessage({ type: 'getModel', requestId: 99 }, '*');
    await new Promise((r) => setTimeout(r, 300));
    return window.harnessLog.filter((m) => m.type === 'model').pop().annotations;
  });
  const by = (q) => anns.find((a) => (a.quote ?? '').startsWith(q));
  const base = { opacity: 1, replies: [], statuses: [], contents: '' };
  Object.assign(by('LLaMA-13B'), {
    author: ALEX, date: ago(50), contents: 'Headline result: a 13B model beats GPT-3 (175B) on most benchmarks.',
    replies: [
      { id: 'r1', author: PRIYA, date: ago(26), contents: 'Which benchmarks? Table 3 is mostly zero-shot common sense reasoning.' },
      { id: 'r2', author: DIEGO, date: ago(3), contents: 'MMLU too (Table 9): 65B is close to PaLM-540B.' },
    ],
    statuses: [{ id: 's1', state: 'Accepted', author: PRIYA, date: ago(2) }],
  });
  Object.assign(by('state-of-the-art'), { author: ALEX, date: ago(49), contents: 'Public data only: this is what makes the paper reproducible.' });
  Object.assign(by('ultimately'), { author: DIEGO, date: ago(20), contents: 'Inference budget beats training budget. Good framing for our deployment discussion.', statuses: [{ id: 's2', state: 'Completed', author: DIEGO, date: ago(5) }] });
  Object.assign(by('We train'), { author: PRIYA, date: ago(27), contents: '1.0T tokens for 7B and 13B, 1.4T for 33B and 65B.' });
  Object.assign(by('Chinchilla'), { author: PRIYA, date: ago(26) });

  // Hand-drawn ellipse around "10× smaller", a text box and a sticky note.
  const b = await phraseBox(cdp, '10× smaller');
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, rx = (b[2] - b[0]) / 2 + 9, ry = (b[3] - b[1]) / 2 + 5;
  const path = [];
  for (let i = 0; i <= 40; i++) {
    const t = (i / 40) * Math.PI * 2.08 - 0.3;
    path.push(cx + rx * Math.cos(t) * (1 + 0.03 * Math.sin(3 * t)), cy + ry * Math.sin(t));
  }
  const abs = await phraseBox(cdp, 'Abstract');
  anns.push(
    { ...base, id: 'ink1', page: 0, type: 'ink', color: [0.88, 0.19, 0.19], author: ALEX, date: ago(48), paths: [path], width: 1.6, rect: [cx - rx - 3, cy - ry - 3, cx + rx + 3, cy + ry + 3] },
    { ...base, id: 'ft1', page: 0, type: 'freetext', color: [0.62, 0.13, 0.13], author: ALEX, date: ago(51), text: 'Week 7 · must read', fontSize: 11, fill: [1, 0.97, 0.82], border: true, rect: [452, 792, 566, 812] },
    { ...base, id: 'n1', page: 0, type: 'note', color: [1, 0.83, 0.23], author: DIEGO, date: ago(4), contents: 'Compare with the Chinchilla scaling laws (Hoffmann et al., 2022).', rect: [abs[2] + 8, abs[1], abs[2] + 26, abs[1] + 18] },
  );
  await cdp.eval((a) => window.loadDoc(a), anns);
  await waitLoad(cdp);
  return anns;
}

/** Clicks an annotation (select tool) so its comment card opens in the panel. */
async function clickAnnotation(cdp, id) {
  const p = await cdp.eval((id) => {
    const el = document.querySelector(`[data-id="${id}"] .hit, [data-id="${id}"] .hit-fill, [data-id="${id}"]`);
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, id);
  await cdp.mouse('mousePressed', p[0], p[1]);
  await cdp.mouse('mouseReleased', p[0], p[1]);
  await sleep(400);
}

async function annotationId(cdp, quoteStart) {
  return cdp.eval(async (q) => {
    window.postMessage({ type: 'getModel', requestId: 98 }, '*');
    await new Promise((r) => setTimeout(r, 200));
    return window.harnessLog.filter((m) => m.type === 'model').pop().annotations.find((a) => (a.quote ?? '').startsWith(q)).id;
  }, quoteStart);
}

scenes.hero = async (cdp) => {
  await open(cdp, 'data=demo&theme=dark');
  await buildReview(cdp);
  await clickAnnotation(cdp, await annotationId(cdp, 'LLaMA-13B'));
  await cdp.eval(() => document.activeElement?.blur?.());
  await sleep(300);
  await cdp.shot('review');
};

scenes.info = async (cdp) => {
  await open(cdp, 'data=demo&theme=light');
  await buildReview(cdp);
  await cdp.eval(() => document.querySelector('button[title="Document info"]').click());
  await cdp.eval(() => { document.querySelector('.viewer').scrollTop = 1500; });
  await sleep(800);
  await cdp.shot('info-light');
};

scenes.selection = async (cdp) => {
  await open(cdp, 'data=demo&theme=dark');
  await buildReview(cdp);
  await cdp.eval(() => { document.querySelector('.viewer').scrollTop = 260; });
  await sleep(700);
  await cdp.eval(selectPhrase, 0, 'Large Languages Models (LLMs) trained on mas-');
  await cdp.eval(() => document.dispatchEvent(new PointerEvent('pointerup')));
  await sleep(600);
  const r = await cdp.eval(() => { const b = document.querySelector('.sel-bar').getBoundingClientRect(); return [b.left, b.top, b.width]; });
  await cdp.shot('selection-toolbar', { x: Math.max(0, r[0] + r[2] / 2 - 450), y: Math.max(36, r[1] - 200), width: 900, height: 460 });
};

scenes.find = async (cdp) => {
  await open(cdp, 'data=demo&theme=dark');
  await cdp.eval(() => document.querySelector('.viewer').focus());
  await cdp.key('f', 'KeyF', 4);
  await sleep(200);
  await cdp.type('LLaMA');
  await sleep(3500);
  await cdp.eval(() => { document.querySelector('.viewer').scrollTop = 0; });
  await sleep(600);
  await cdp.shot('find', { x: 290, y: 64, width: 830, height: 500 });
};

scenes.pages = async (cdp) => {
  await open(cdp, 'data=demo&theme=dark');
  await buildReview(cdp);
  // Insert the review page after page 1, select two pages and show a file dragged between pages 3 and 4.
  await cdp.eval(() => document.querySelectorAll('.thumb')[0].click());
  await cdp.eval(() => document.querySelector('.thumbs-header button[title^="Insert pages"]').click());
  await sleep(2000);
  await cdp.eval(() => { const t = document.querySelectorAll('.thumb'); t[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); t[1].dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true })); });
  await sleep(1500);
  await cdp.eval(() => { document.querySelector('.viewer').scrollTop = 0; document.querySelector('.thumbs-list').scrollTop = 0; document.querySelectorAll('.toast').forEach((t) => t.remove()); });
  await sleep(1200);
  await cdp.eval(() => {
    const list = document.querySelector('.thumbs-list');
    const t = document.querySelectorAll('.thumb')[3].getBoundingClientRect();
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([37, 80, 68, 70])], 'appendix.pdf', { type: 'application/pdf' }));
    list.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: t.left + 40, clientY: t.top + 8 }));
    window.dragGhost(t.left + 60, t.top + 4, 'appendix.pdf');
  });
  await sleep(300);
  await cdp.shot('pages');
};

scenes.sign = async (cdp) => {
  await open(cdp, 'data=demo&theme=dark');
  // Append the review page and sign it in its signature box.
  await cdp.eval(() => { const t = document.querySelectorAll('.thumb'); t[t.length - 1].click(); });
  await cdp.eval(() => document.querySelector('.thumbs-header button[title^="Insert pages"]').click());
  await sleep(2000);
  await cdp.eval(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  await cdp.eval(() => { const v = document.querySelector('.viewer'); v.scrollTop = v.scrollHeight; });
  await sleep(1200);
  const box = await cdp.eval(() => {
    const pages = document.querySelectorAll('.page');
    const r = pages[pages.length - 1].getBoundingClientRect();
    const k = r.width / 595;
    return [r.left + 319 * k, r.top + (842 - 176) * k, r.left + 541 * k, r.top + (842 - 84) * k];
  });
  await cdp.eval(() => document.querySelector('.sign-btn').click());
  await sleep(300);
  await cdp.mouse('mousePressed', box[0], box[1]);
  for (let i = 1; i <= 6; i++) await cdp.mouse('mouseMoved', box[0] + ((box[2] - box[0]) * i) / 6, box[1] + ((box[3] - box[1]) * i) / 6);
  await cdp.mouse('mouseReleased', box[2], box[3]);
  await sleep(600);
  await cdp.eval(() => {
    const pw = document.querySelector('.modal input[type="password"]');
    if (pw) { pw.value = 'demo-pass'; pw.dispatchEvent(new Event('input', { bubbles: true })); }
    [...document.querySelectorAll('.modal .seg-btn')].find((b) => /saved/i.test(b.textContent))?.click();
    [...document.querySelectorAll('.modal .saved-item')].find((x) => x.querySelector('img'))?.click();
    document.activeElement?.blur?.();
  });
  await sleep(500);
  await cdp.shot('sign');
};

scenes.signatures = async (cdp) => {
  await open(cdp, 'data=signed&theme=dark');
  await cdp.eval(() => document.querySelector('.banner .icon-btn')?.click());
  await cdp.eval(() => [...document.querySelectorAll('.tab')].find((b) => /signatures/i.test(b.textContent)).click());
  await cdp.eval(() => document.querySelector('.sig-card').click());
  await sleep(1500);
  await cdp.shot('signatures');
};


scenes.gif = async (cdp) => {
  const frames = [];
  const dir = join(tmpdir(), `inkseal-gif-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  const clip = { x: 592, y: 300, width: 848, height: 520 };
  const frame = async (delay) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } });
    const f = join(dir, `f${String(frames.length).padStart(3, '0')}.png`);
    writeFileSync(f, Buffer.from(r.data, 'base64'));
    frames.push([f, delay]);
  };
  await open(cdp, 'data=demo&theme=dark');
  await buildReview(cdp);
  await cdp.eval(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  const phrase = 'LLaMA-13B outperforms GPT-3 on most bench-';
  // Pointer path over the words while the selection grows.
  const words = await cdp.eval((ph, src) => {
    const f = eval('(' + src + ')');
    f(0, ph);
    const rs = [...getSelection().getRangeAt(0).getClientRects()].filter((r) => r.width > 1);
    getSelection().removeAllRanges();
    const r = rs[0];
    return [r.left, r.top + r.height / 2, r.right];
  }, phrase, selectPhrase.toString());
  await cdp.eval((x, y) => window.cursor(x, y), words[0] - 30, words[1] + 40);
  await frame(90);
  await cdp.eval((x, y) => window.cursor(x, y), words[0], words[1]);
  await frame(40);
  for (const n of [9, 20, 31, phrase.length]) {
    await cdp.eval(selectPhrase, 0, phrase.slice(0, n));
    const x = words[0] + ((words[2] - words[0]) * n) / phrase.length;
    await cdp.eval((x, y) => window.cursor(x, y), x, words[1]);
    await frame(18);
  }
  await cdp.eval(() => document.dispatchEvent(new PointerEvent('pointerup')));
  await sleep(500);
  await frame(80);
  const sw = await cdp.eval(() => { const b = document.querySelectorAll('.sel-bar .swatch')[1].getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
  await cdp.eval((x, y) => window.cursor(x, y), sw[0], sw[1]);
  await frame(60);
  await cdp.mouse('mousePressed', sw[0], sw[1]);
  await cdp.mouse('mouseReleased', sw[0], sw[1]);
  await sleep(700);
  await frame(90);
  const ta = await cdp.eval(() => { const t = document.querySelector('.card.selected textarea.comment-input'); const b = t.getBoundingClientRect(); return [b.left + 30, b.top + b.height / 2]; });
  await cdp.eval((x, y) => window.cursor(x, y), ta[0], ta[1]);
  await frame(50);
  await cdp.mouse('mousePressed', ta[0], ta[1]);
  await cdp.mouse('mouseReleased', ta[0], ta[1]);
  await cdp.eval((x, y) => window.cursor(x, y), ta[0] + 230, ta[1] + 60);
  const text = 'Same claim as the abstract, now with numbers.';
  for (let i = 0; i < text.length; i += 4) {
    await cdp.type(text.slice(i, i + 4));
    await frame(i + 4 >= text.length ? 160 : 8);
  }
  await cdp.eval(() => document.activeElement.blur());
  await sleep(400);
  await frame(220);
  const out = `${OUT}/demo.gif`;
  const args = ['-loop', '0'];
  for (const [f, d] of frames) args.push('-delay', String(d), f);
  args.push('-resize', '50%', '-dither', 'FloydSteinberg', '-colors', '160', '-layers', 'OptimizePlus', out);
  await new Promise((res, rej) => spawn('magick', args, { stdio: 'inherit' }).on('exit', (c) => (c ? rej(new Error('magick failed')) : res())));
  rmSync(dir, { recursive: true, force: true });
  console.log('saved', out, frames.length, 'frames');
};

scenes.touchbar = async (cdp) => {
  await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/dev/shots/touchbar.html' });
  await sleep(1200);
  const r = await cdp.eval(() => { const b = document.querySelector('.stage').getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }; });
  await cdp.shot('touchbar', r);
};

scenes.social = async (cdp) => {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 640, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/dev/shots/social.html' });
  await sleep(1500);
  await cdp.shot('social');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: false });
};

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
