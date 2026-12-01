// Writes the annotation model back into the PDF as an incremental update. Unchanged annotations are
// left untouched, changed ones are rewritten under the same object number, deleted ones leave /Annots.
import { PDFArray, PDFDict, PDFDocument, PDFImage, PDFName, PDFRef } from 'pdf-lib';
import { isIdentityLayout, type Annotation, type DocMetadata, type PageSlot, type Reply, type StatusChange } from '../shared/model';
import { applyLayout, loadSources } from './pages';
import { buildAppearance, FontCache, AppearanceContext } from './appearance';
import { ChangeTracker, writeIncremental } from './incremental';
import { ManagedEntry, snapshotOf, snapshotReply } from './importer';
import { fmt, getArray, pdfDate, pdfText } from './util';

const SUBTYPE: Record<Annotation['type'], string> = {
  highlight: 'Highlight',
  underline: 'Underline',
  strikeout: 'StrikeOut',
  squiggly: 'Squiggly',
  ink: 'Ink',
  square: 'Square',
  circle: 'Circle',
  line: 'Line',
  freetext: 'FreeText',
  note: 'Text',
  image: 'Stamp',
};

const F_PRINT = 4, F_NOZOOM = 8, F_NOROTATE = 16, F_HIDDEN = 2;

type Role = { id: string; role: 'parent' | 'popup' | 'reply' | 'status'; child?: string };

export interface SaveResult {
  bytes: Uint8Array;
  changed: boolean;
}

export async function saveAnnotations(
  original: Uint8Array,
  managed: Map<string, ManagedEntry>,
  annotations: Annotation[],
  meta?: { current: DocMetadata; original: DocMetadata },
  layout?: { pages: PageSlot[]; sources: Map<string, Uint8Array> },
): Promise<SaveResult> {
  const doc = await PDFDocument.load(original, { updateMetadata: false });
  const ctx = doc.context;
  const tracker = new ChangeTracker(doc, original);
  if (meta) writeMetadata(doc, tracker, meta.current, meta.original);
  // Page structure first: annotation page numbers refer to the new order.
  const pages =
    layout && !isIdentityLayout(layout.pages, doc.getPageCount())
      ? await applyLayout(doc, layout.pages, await loadSources(layout.sources, layout.pages), tracker)
      : doc.getPages();
  const byId = new Map(annotations.map((a) => [a.id, a]));

  const roles = new Map<string, Role>();
  for (const [id, e] of managed) {
    roles.set(e.ref.tag, { id, role: 'parent' });
    if (e.popup) roles.set(e.popup.tag, { id, role: 'popup' });
    for (const [rid, r] of e.replies) roles.set(r.ref.tag, { id, role: 'reply', child: rid });
    for (const [sid, s] of e.statuses) roles.set(s.ref.tag, { id, role: 'status', child: sid });
  }

  const fonts = new FontCache(doc);
  const images = new Map<string, PDFImage>();
  const ac: AppearanceContext = { doc, fonts, images };

  const needsWrite = (a: Annotation) => {
    const e = managed.get(a.id);
    return !e || e.snapshot !== snapshotOf(a);
  };
  for (const a of annotations) {
    if (a.type === 'image' && needsWrite(a)) {
      const bytes = Buffer.from(a.data, 'base64');
      images.set(a.id, a.mime === 'image/jpeg' ? await doc.embedJpg(bytes) : await doc.embedPng(bytes));
    }
  }

  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi];
    const pageRef = page.ref;
    const annotsRaw = page.node.get(PDFName.of('Annots'));
    const arr = getArray(ctx, page.node, 'Annots');
    const items = arr ? arr.asArray() : [];
    const out: any[] = [];
    let changed = false;

    for (const item of items) {
      const role = item instanceof PDFRef ? roles.get(item.tag) : undefined;
      if (!role) {
        out.push(item);
        continue;
      }
      const ann = byId.get(role.id);
      const entry = managed.get(role.id)!;
      if (!ann) {
        changed = true; // parent deleted: drop it and everything attached
        continue;
      }
      const ref = item as PDFRef;
      if (role.role === 'parent') {
        out.push(ref);
        if (needsWrite(ann)) {
          ctx.assign(ref, await annotDict(ann, pageRef, ac, entry.popup));
          tracker.touch(ref);
        }
      } else if (role.role === 'popup') {
        out.push(ref);
      } else if (role.role === 'reply') {
        const r = ann.replies.find((x) => x.id === role.child);
        if (!r) {
          changed = true;
          continue;
        }
        out.push(ref);
        if (snapshotReply(r) !== entry.replies.get(r.id)!.snapshot) {
          ctx.assign(ref, ctx.obj(replyDict(ann, r, entry.ref, pageRef)));
          tracker.touch(ref);
        }
      } else {
        const s = ann.statuses.find((x) => x.id === role.child);
        if (!s) {
          changed = true;
          continue;
        }
        out.push(ref);
        if (snapshotReply(s) !== entry.statuses.get(s.id)!.snapshot) {
          ctx.assign(ref, ctx.obj(statusDict(ann, s, entry.ref, pageRef)));
          tracker.touch(ref);
        }
      }
    }

    for (const ann of annotations) {
      if (ann.page !== pi) continue;
      const entry = managed.get(ann.id);
      let parentRef: PDFRef;
      if (!entry) {
        parentRef = ctx.nextRef();
        let popupRef: PDFRef | undefined;
        if (ann.type === 'note') {
          popupRef = ctx.register(ctx.obj(popupDict(ann, parentRef)));
        }
        ctx.assign(parentRef, await annotDict(ann, pageRef, ac, popupRef));
        out.push(parentRef);
        if (popupRef) out.push(popupRef);
        changed = true;
      } else {
        parentRef = entry.ref;
      }
      for (const r of ann.replies) {
        if (entry?.replies.has(r.id)) continue;
        out.push(ctx.register(ctx.obj(replyDict(ann, r, parentRef, pageRef))));
        changed = true;
      }
      for (const s of ann.statuses) {
        if (entry?.statuses.has(s.id)) continue;
        out.push(ctx.register(ctx.obj(statusDict(ann, s, parentRef, pageRef))));
        changed = true;
      }
    }

    if (changed) {
      const newArr = ctx.obj(out);
      if (annotsRaw instanceof PDFRef) {
        ctx.assign(annotsRaw, newArr);
        tracker.touch(annotsRaw);
      } else {
        page.node.set(PDFName.of('Annots'), newArr);
        tracker.touch(pageRef);
      }
    }
  }

  for (const img of images.values()) await img.embed();
  await fonts.flush();

  if (!tracker.hasChanges) return { bytes: original, changed: false };
  return { bytes: writeIncremental(original, tracker).bytes, changed: true };
}

const META_KEYS: [keyof DocMetadata, string][] = [['title', 'Title'], ['author', 'Author'], ['subject', 'Subject'], ['keywords', 'Keywords']];

/** Updates the Info dictionary when title/author/subject/keywords changed. */
function writeMetadata(doc: PDFDocument, tracker: ChangeTracker, cur: DocMetadata, orig: DocMetadata) {
  if (META_KEYS.every(([k]) => (cur[k] ?? '') === (orig[k] ?? ''))) return;
  const ctx = doc.context;
  let infoRef = ctx.trailerInfo.Info;
  let info = infoRef instanceof PDFRef ? ctx.lookup(infoRef) : infoRef;
  if (info instanceof PDFDict && infoRef instanceof PDFRef) {
    tracker.touch(infoRef);
  } else {
    info = info instanceof PDFDict ? info : (ctx.obj({}) as PDFDict);
    infoRef = ctx.register(info as PDFDict);
    ctx.trailerInfo.Info = infoRef;
  }
  const dict = info as PDFDict;
  for (const [k, key] of META_KEYS) {
    if ((cur[k] ?? '') === (orig[k] ?? '')) continue;
    const v = (cur[k] ?? '').trim();
    if (v) dict.set(PDFName.of(key), pdfText(v));
    else dict.delete(PDFName.of(key));
  }
  dict.set(PDFName.of('ModDate'), pdfText(pdfDate()));
}

function common(ann: Annotation, pageRef: PDFRef): Record<string, any> {
  return {
    Type: 'Annot',
    Subtype: SUBTYPE[ann.type],
    Rect: ann.rect.map((v) => +fmt(v)),
    NM: pdfText(ann.id),
    T: pdfText(ann.author || ''),
    M: pdfText(pdfDate(ann.date)),
    CreationDate: pdfText(pdfDate(ann.date)),
    C: ann.color.map((v) => +fmt(v)),
    CA: ann.opacity ?? 1,
    F: F_PRINT,
    P: pageRef,
  };
}

async function annotDict(ann: Annotation, pageRef: PDFRef, ac: AppearanceContext, popup?: PDFRef): Promise<PDFDict> {
  const ctx = ac.doc.context;
  const d = common(ann, pageRef);
  if (ann.contents) d.Contents = pdfText(ann.contents);
  if (popup) d.Popup = popup;
  switch (ann.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
      d.QuadPoints = ann.quads.map((v) => +fmt(v));
      break;
    case 'ink':
      d.InkList = ann.paths.map((p) => p.map((v) => +fmt(v)));
      d.BS = { Type: 'Border', W: ann.width, S: 'S' };
      break;
    case 'square':
    case 'circle':
      d.BS = { Type: 'Border', W: ann.width, S: 'S' };
      if (ann.fill) d.IC = ann.fill.map((v) => +fmt(v));
      break;
    case 'line':
      d.L = ann.points.map((v) => +fmt(v));
      d.LE = [ann.arrowStart ? 'OpenArrow' : 'None', ann.arrowEnd ? 'OpenArrow' : 'None'];
      d.BS = { Type: 'Border', W: ann.width, S: 'S' };
      break;
    case 'freetext': {
      const [r, g, b] = ann.color;
      d.Contents = pdfText(ann.text);
      d.DA = pdfText(`/Helv ${fmt(ann.fontSize)} Tf ${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
      d.BS = { Type: 'Border', W: ann.border ? 1 : 0, S: 'S' };
      if (ann.fill) d.C = ann.fill.map((v) => +fmt(v));
      else delete d.C;
      d.Q = 0;
      break;
    }
    case 'note':
      d.Name = 'Comment';
      d.Open = false;
      d.F = F_PRINT | F_NOZOOM | F_NOROTATE;
      break;
    case 'image':
      d.Name = ann.signature ? 'Signature' : 'Image';
      break;
  }
  const ap = await buildAppearance(ann, ac);
  if (ap) d.AP = { N: ap };
  return ctx.obj(d) as PDFDict;
}

function popupDict(ann: Annotation, parent: PDFRef): Record<string, any> {
  const [, , x2, y2] = ann.rect;
  return { Type: 'Annot', Subtype: 'Popup', Rect: [x2, y2 - 120, x2 + 200, y2], Parent: parent, Open: false, F: F_PRINT | F_NOZOOM | F_NOROTATE };
}

function childRect(ann: Annotation): number[] {
  const [x1, , , y2] = ann.rect;
  return [x1, y2 - 20, x1 + 20, y2].map((v) => +fmt(v));
}

function replyDict(ann: Annotation, r: Reply, parent: PDFRef, pageRef: PDFRef): Record<string, any> {
  return {
    Type: 'Annot',
    Subtype: 'Text',
    Rect: childRect(ann),
    IRT: parent,
    RT: 'R',
    NM: pdfText(r.id),
    T: pdfText(r.author || ''),
    M: pdfText(pdfDate(r.date)),
    CreationDate: pdfText(pdfDate(r.date)),
    Contents: pdfText(r.contents),
    Name: 'Comment',
    C: ann.color.map((v) => +fmt(v)),
    F: F_PRINT | F_NOZOOM | F_NOROTATE,
    P: pageRef,
    Open: false,
  };
}

function statusDict(ann: Annotation, s: StatusChange, parent: PDFRef, pageRef: PDFRef): Record<string, any> {
  return {
    Type: 'Annot',
    Subtype: 'Text',
    Rect: childRect(ann),
    IRT: parent,
    RT: 'R',
    NM: pdfText(s.id),
    T: pdfText(s.author || ''),
    M: pdfText(pdfDate(s.date)),
    Contents: pdfText(`${s.state} set by ${s.author}`),
    State: pdfText(s.state),
    StateModel: pdfText('Review'),
    Name: 'Comment',
    F: F_HIDDEN | F_PRINT | F_NOZOOM | F_NOROTATE,
    P: pageRef,
    Open: false,
  };
}

export { PDFArray };
