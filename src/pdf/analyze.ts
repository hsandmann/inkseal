import { PDFDocument } from 'pdf-lib';
import type { Annotation, DocInfo } from '../shared/model';
import { displayCopy, importAnnotations, ManagedEntry } from './importer';
import { listSignatures } from '../sign/verify';

export interface LoadedState {
  bytes: Uint8Array;
  display: Uint8Array;
  annotations: Annotation[];
  managed: Map<string, ManagedEntry>;
  info: DocInfo;
}

export async function analyze(bytes: Uint8Array): Promise<LoadedState> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e: any) {
    if (/encrypt/i.test(String(e?.message))) {
      return { bytes, display: bytes, annotations: [], managed: new Map(), info: { pageCount: 0, encrypted: true, signatures: [] } };
    }
    throw e;
  }
  if (doc.isEncrypted) {
    return { bytes, display: bytes, annotations: [], managed: new Map(), info: { pageCount: doc.getPageCount(), encrypted: true, signatures: [] } };
  }
  const imp = await importAnnotations(doc);
  let signatures: DocInfo['signatures'] = [];
  try {
    signatures = listSignatures(doc, bytes);
  } catch {
    signatures = [];
  }
  let display = bytes;
  try {
    display = await displayCopy(bytes, imp.managed);
  } catch {
    display = bytes;
  }
  return { bytes, display, annotations: imp.annotations, managed: imp.managed, info: { pageCount: imp.pageCount, encrypted: false, signatures } };
}

