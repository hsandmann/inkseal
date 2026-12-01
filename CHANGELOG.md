# Changelog

## Unreleased

- Thumbnail panel (toggle with the button at the left of the toolbar): click to go to a page, drag to
  reorder, rotate, delete (`Del`), multi-select with `Shift`/`Cmd`.
- Merge: drop PDF or image files (PNG, JPEG, WebP, GIF…) on the thumbnails to insert them at that
  position, or on the page to insert after the current page; also **+** in the panel and
  *Insert into Open PDF* in the Explorer context menu. Page edits join undo/redo and are saved as an
  incremental update.
- Touch Bar (MacBook Pro): with text selected it shows five highlight colors, underline, strikeout,
  squiggly and comment, like Preview; with an annotation selected, the colors recolor it and the trash
  deletes it. The same actions are in the command palette.
- Floating toolbar next to selected text: highlight colors, underline, strikeout, squiggly, comment
  and copy (`inkseal.selectionToolbar` turns it off; `Esc` closes it).
- Find (`Cmd/Ctrl+F`): ignores case and accents, joins words hyphenated at line breaks, `Enter`/`Shift+Enter`
  or `Cmd/Ctrl+G` to move between matches.
- Policy hash fix: validar.iti.gov.br no longer rejects IdAaEtsSigPolicyId.
- Info tab: document properties, with editable title, author, subject and keywords saved as an incremental update.
- Certificate and password inside the sign dialog; openssl fallback for PKCS#12 files node-forge cannot read.
- Fixes: PDFs failing to open in VS Code ("t.slice is not a function"), reload after signing, stale webview cache.

## 0.1.0

- First release: PDF viewer with highlights, underline, strikeout, squiggly, notes, threaded replies,
  review status, free text, ink, rectangles, ellipses, lines, arrows, images and handwritten signatures.
- Digital signatures with PKCS#12 certificates (PAdES, ICP-Brasil AD-RB policy, optional RFC 3161 timestamp).
- Signature panel with integrity verification.
- Incremental saves that keep earlier signatures intact.
