# Changelog

## Unreleased

- Info tab: document properties, with editable title, author, subject and keywords saved as an incremental update.
- Certificate and password inside the sign dialog; openssl fallback for PKCS#12 files node-forge cannot read.
- Fixes: PDFs failing to open in VS Code ("t.slice is not a function"), reload after signing, stale webview cache.

## 0.1.0

- First release: PDF viewer with highlights, underline, strikeout, squiggly, notes, threaded replies,
  review status, free text, ink, rectangles, ellipses, lines, arrows, images and handwritten signatures.
- Digital signatures with PKCS#12 certificates (PAdES, ICP-Brasil AD-RB policy, optional RFC 3161 timestamp).
- Signature panel with integrity verification.
- Incremental saves that keep earlier signatures intact.
