# Changelog

## 0.1.7

- Store name back to Inkseal PDF.

## 0.1.6

- Store name: Inkseal PDF Viewer, Editor & Signer, so the extension shows up in searches for a PDF viewer,
  editor or signer.

## 0.1.5

- The certificate signing dialog now has the same handwritten signature tabs as the signature pad: None,
  Saved, Draw, Type and Image. A new signature can be made there without leaving the dialog.
- README: the VS Code Marketplace version badge, retired by shields.io, now comes from vsmarketplacebadges.dev.

## 0.1.4

- Shorter store name: Inkseal PDF.

## 0.1.3

- New icon: round and lighter, with the page, the signature and the seal on a light blue circle. The
  store banner follows it.

## 0.1.2

- The comments, signatures and info panel on the right now starts closed, leaving the page more room.
  Open it with the panel button in the toolbar; it also opens by itself when you add a comment.

## 0.1.0

First public release.

- **Viewer:** fast PDF.js rendering, zoom, page navigation, thumbnail panel, find (`Cmd/Ctrl+F`) that
  ignores case and accents, document info with editable title, author, subject and keywords.
- **Review:** highlight, underline, strikeout and squiggly on text or on any area of scanned pages; sticky
  notes; comment threads with replies and review status; filters; export comments to Markdown.
- **Markup:** pen, rectangles, ellipses, lines, arrows, text boxes and images, with color, width, fill and
  opacity; floating toolbar next to selected text; Touch Bar actions on MacBook Pro.
- **Pages:** reorder, rotate and delete pages; merge PDFs and images by dropping them on the thumbnails or
  with *Insert into Open PDF* in the Explorer.
- **Signatures:** handwritten signatures (draw, type or upload); PAdES signatures with PKCS#12
  certificates, visible or invisible, optional RFC 3161 timestamp, ICP-Brasil AD-RB policy (approved by
  validar.iti.gov.br); signature panel with integrity check.
- **Safe saves:** every change is an incremental update, so the original bytes and earlier signatures
  stay intact; undo/redo, hot exit and *Save As* through VS Code.
- English and Portuguese interface.
