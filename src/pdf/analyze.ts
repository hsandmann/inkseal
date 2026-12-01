import { PDFDocument } from 'pdf-lib';
import type { Annotation, DocInfo, DocMetadata } from '../shared/model';
import { emptyMetadata, readProperties } from './info';
import { displayCopy, importAnnotations, ManagedEntry } from './importer';
import { listSignatures } from '../sign/verify';

export interface LoadedState {
  bytes: Uint8Array;
  display: Uint8Array;
  annotations: Annotation[];
  managed: Map<string, ManagedEntry>;
  info: DocInfo;
  /** Editable metadata as read from the file (change detection on save). */
  metadata: DocMetadata;
}

/** Properties for the Info panel; never fails the load. */
export function safeProperties(doc: PDFDocument | null, bytes: Uint8Array, encrypted: boolean) {
  try {
    return readProperties(doc, bytes, encrypted);
  } catch {
    return undefined;
  }
}

async function loadEncrypted(bytes: Uint8Array): Promise<PDFDocument | null> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  } catch {
    return null;
  }
}

export async function analyze(bytes: Uint8Array): Promise<LoadedState> {
  let doc: PDFDocument;
  const encryptedState = async (): Promise<LoadedState> => {
    const d = await loadEncrypted(bytes);
    const properties = safeProperties(d, bytes, true);
    return { bytes, display: bytes, annotations: [], managed: new Map(), metadata: emptyMetadata(), info: { pageCount: d?.getPageCount() ?? 0, encrypted: true, signatures: [], properties } };
  };
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e: any) {
    if (/encrypt/i.test(String(e?.message))) return encryptedState();
    throw e;
  }
  if (doc.isEncrypted) return encryptedState();
  const imp = await importAnnotations(doc);
  let signatures: DocInfo['signatures'] = [];
  try {
    signatures = listSignatures(doc, bytes);
  } catch {
    signatures = [];
  }
  const properties = safeProperties(doc, bytes, false);
  let display = bytes;
  try {
    display = await displayCopy(bytes, imp.managed);
  } catch {
    display = bytes;
  }
  return {
    bytes,
    display,
    annotations: imp.annotations,
    managed: imp.managed,
    metadata: properties?.metadata ?? emptyMetadata(),
    info: { pageCount: imp.pageCount, encrypted: false, signatures, properties },
  };
}
