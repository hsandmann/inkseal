// Shared annotation model used by the extension host and the webview.
// Coordinates are always in PDF user space (points, origin bottom-left of the page box).

export type RGB = [number, number, number]; // 0..1

export type ReviewState = 'None' | 'Accepted' | 'Rejected' | 'Cancelled' | 'Completed';

export interface Reply {
  id: string;
  author: string;
  date: string; // ISO 8601
  contents: string;
}

export interface StatusChange {
  id: string;
  state: ReviewState;
  author: string;
  date: string;
}

interface AnnBase {
  /** Stable id, written to the PDF as /NM. */
  id: string;
  /** 0-based page index. */
  page: number;
  /** [x1, y1, x2, y2] bounding box in user space. */
  rect: [number, number, number, number];
  color: RGB;
  opacity: number;
  author: string;
  date: string;
  /** Comment text (/Contents). */
  contents: string;
  replies: Reply[];
  statuses: StatusChange[];
  /** Text under a text markup, for the comments panel (not written to the PDF). */
  quote?: string;
}

export interface MarkupAnn extends AnnBase {
  type: 'highlight' | 'underline' | 'strikeout' | 'squiggly';
  /** 8 numbers per quad: x1 y1 x2 y2 x3 y3 x4 y4 (upper-left, upper-right, lower-left, lower-right). */
  quads: number[];
}

export interface InkAnn extends AnnBase {
  type: 'ink';
  /** Each path is a flat [x, y, x, y, ...] list. */
  paths: number[][];
  width: number;
}

export interface ShapeAnn extends AnnBase {
  type: 'square' | 'circle';
  width: number;
  fill: RGB | null;
}

export interface LineAnn extends AnnBase {
  type: 'line';
  points: [number, number, number, number];
  width: number;
  arrowStart: boolean;
  arrowEnd: boolean;
}

export interface FreeTextAnn extends AnnBase {
  type: 'freetext';
  text: string;
  fontSize: number;
  fill: RGB | null;
  border: boolean;
}

export interface NoteAnn extends AnnBase {
  type: 'note';
}

export interface ImageAnn extends AnnBase {
  type: 'image';
  /** Base64 of the image bytes. */
  data: string;
  mime: 'image/png' | 'image/jpeg';
  /** Placed as a handwritten signature (stamp named /Signature). */
  signature: boolean;
}

export type Annotation = MarkupAnn | InkAnn | ShapeAnn | LineAnn | FreeTextAnn | NoteAnn | ImageAnn;
export type AnnType = Annotation['type'];

export interface SignatureInfo {
  field: string;
  page: number | null;
  rect: [number, number, number, number] | null;
  signer: string;
  cpf?: string;
  issuer: string;
  signedAt: string | null;
  reason?: string;
  location?: string;
  subFilter: string;
  /** Digest over the byte range matches the signed messageDigest and the RSA/ECDSA signature verifies. */
  intact: boolean;
  /** The signature covers the whole file (no later incremental updates). */
  coversWholeFile: boolean;
  timestamped: boolean;
  error?: string;
}

export interface DocMetadata {
  title: string;
  author: string;
  subject: string;
  keywords: string;
}

export interface PdfProperties {
  metadata: DocMetadata;
  creator: string;
  producer: string;
  created: string | null;
  modified: string | null;
  pdfVersion: string;
  fileSize: number;
  /** Number of saved revisions (1 + incremental updates). */
  revisions: number;
  linearized: boolean;
  pageCount: number;
  pageSizes: { w: number; h: number; count: number; name: string | null }[];
  encrypted: boolean;
  permissions: { print: boolean; modify: boolean; copy: boolean; annotate: boolean; fillForms: boolean; highQualityPrint: boolean } | null;
  formFields: number;
  attachments: string[];
  fonts: { name: string; type: string; embedded: boolean }[];
  tagged: boolean;
  pdfa: string | null;
}

export interface DocInfo {
  pageCount: number;
  encrypted: boolean;
  signatures: SignatureInfo[];
  properties?: PdfProperties;
}

// ---- page layout ----

/** One page of the edited document: page `index` of source `src` ('' = this file), plus extra rotation. */
export interface PageSlot {
  src: string;
  index: number;
  /** Clockwise rotation added to the page's own /Rotate: 0, 90, 180 or 270. */
  rotate: number;
}

/** A PDF inserted into the document (dropped or picked file; images are converted to one-page PDFs). */
export interface PageSource {
  id: string;
  name: string;
  pageCount: number;
}

export function identityLayout(pageCount: number): PageSlot[] {
  return Array.from({ length: pageCount }, (_, index) => ({ src: '', index, rotate: 0 }));
}

export function isIdentityLayout(pages: PageSlot[] | undefined | null, pageCount: number): boolean {
  if (!pages) return true;
  return pages.length === pageCount && pages.every((p, i) => p.src === '' && p.index === i && !(p.rotate % 360));
}

export function slotKey(s: PageSlot): string {
  return `${s.src}:${s.index}`;
}

// ---- messages ----

export interface SignRequest {
  visible: boolean;
  page: number;
  rect: [number, number, number, number];
  reason: string;
  location: string;
  /** Optional handwritten signature image (base64 PNG) drawn in the appearance. */
  image: string | null;
  /** Certificate password typed in the sign dialog (never stored by the webview). */
  password: string;
}

export type ToWebview =
  | { type: 'load'; pdf: Uint8Array; annotations: Annotation[]; metadata: DocMetadata; pages: PageSlot[]; sources: (PageSource & { pdf: Uint8Array })[]; info: DocInfo; settings: WebviewSettings; restoreView?: ViewState }
  | { type: 'info'; info: DocInfo }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'getModel'; requestId: number }
  | { type: 'savedSignatures'; images: string[] }
  | { type: 'settings'; settings: WebviewSettings }
  | { type: 'startSignPlacement' }
  | { type: 'toast'; text: string; kind?: 'info' | 'error' }
  | { type: 'imagePicked'; purpose: 'image' | 'signature'; data: string; mime: 'image/png' | 'image/jpeg' }
  | { type: 'signDone'; ok: boolean; error?: string; wrongPassword?: boolean }
  | { type: 'certificate'; path: string; name: string }
  /** Answer to addFiles/pickPages (requestId 0: files sent from the Explorer, insert after the current page). */
  | { type: 'sourcesAdded'; requestId: number; sources: (PageSource & { pdf: Uint8Array })[]; errors: string[] }
  | { type: 'find' }
  /** Touch Bar button: markup the selected text, or restyle/comment/delete the selected annotation. */
  | { type: 'quickAction'; action: QuickAction; color?: string };

export type QuickAction = 'highlight' | 'underline' | 'strikeout' | 'squiggly' | 'comment' | 'color' | 'delete';

export type FromWebview =
  | { type: 'ready' }
  | { type: 'edit'; label: string }
  | { type: 'model'; requestId: number; annotations: Annotation[]; metadata: DocMetadata; pages: PageSlot[]; view: ViewState }
  | { type: 'pickImage'; purpose: 'image' | 'signature' }
  | { type: 'saveSignatureImage'; image: string }
  | { type: 'deleteSignatureImage'; index: number }
  | { type: 'sign'; request: SignRequest }
  | { type: 'getCertificate' }
  | { type: 'chooseCertificate' }
  | { type: 'error'; text: string }
  | { type: 'openExternal'; url: string }
  /** Files dropped on the editor; `refSize` is the page size images are fitted to. */
  | { type: 'addFiles'; requestId: number; files: { name: string; data: Uint8Array }[]; refSize: [number, number] }
  | { type: 'pickPages'; requestId: number; refSize: [number, number] }
  | { type: 'setThumbnails'; visible: boolean }
  /** What is selected, for the Touch Bar (context keys inkseal.textSelected / inkseal.annotationSelected). */
  | { type: 'selectionState'; text: boolean; annotation: boolean };

export interface ViewState {
  page: number;
  zoom: number | 'fit-width' | 'fit-page';
  scrollTop: number;
}

export interface WebviewSettings {
  author: string;
  colors: string[];
  locale: 'pt' | 'en';
  signReason: string;
  signLocation: string;
  readOnly: boolean;
  /** Thumbnail panel visible (remembered across documents). */
  thumbnails: boolean;
  /** Floating toolbar next to selected text. */
  selectionToolbar: boolean;
}

export function newId(): string {
  const r = (globalThis as any).crypto?.randomUUID?.();
  if (r) return 'ink-' + r;
  return 'ink-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
