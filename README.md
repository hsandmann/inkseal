<p align="center"><img src="media/icon.png" width="96" alt="Inkseal"></p>

<h1 align="center">Inkseal</h1>

<p align="center"><b>Review, annotate and digitally sign PDFs without leaving VS Code.</b></p>

Inkseal turns VS Code into a PDF review desk. Highlight and comment, discuss in threads, mark review
status, draw, add text and images, place a handwritten signature, then seal the document with your
digital certificate. Everything is saved as standard PDF annotations, so Acrobat, Preview, browsers
and other readers show exactly what you did.

## Features

| | |
|---|---|
| 🖍️ **Text markup** | Highlight, underline, strikeout and squiggly on selected text, or on any area of scanned pages |
| 💬 **Review** | Sticky notes, comments on every annotation, threaded replies, review status (Accepted, Rejected, Cancelled, Completed), filter by text or status, export comments to Markdown |
| ✏️ **Draw and write** | Pen, rectangles, ellipses, lines, arrows and text boxes, with color, width, fill and opacity |
| 🖼️ **Images** | Insert PNG/JPEG files or paste from the clipboard; move and resize them |
| ✍️ **Handwritten signature** | Draw it, type it in a script font or upload a photo (with white-background removal); keep your favorite signatures for later |
| 🔏 **Digital signature** | Sign with a PKCS#12 certificate (`.pfx`/`.p12`, such as an ICP-Brasil A1): PDF Advanced Electronic Signatures (PAdES), visible or invisible, with an optional trusted timestamp |
| ✅ **Signature panel** | Lists every signature in the file and checks its integrity |
| 🗂️ **Pages** | Thumbnail panel; drag to reorder, rotate and delete pages; drop PDFs or images (from Finder/Explorer) to merge them into the document, like macOS Preview |
| 🫧 **Selection toolbar** | Select text and a floating bar offers highlight colors, underline, strikeout, squiggly, comment and copy |
| ⌨️ **Touch Bar** | Select text and tap a highlight color, underline, strikeout or comment on the MacBook Pro Touch Bar, as in Preview; tap another color to recolor |
| 🔎 **Find** | `Cmd/Ctrl+F` searches the whole document, ignoring case and accents, with every match highlighted |
| ℹ️ **Document info** | Title, author, subject and keywords (editable), creator, producer, dates, PDF version, PDF/A, size, revisions, page sizes, encryption and permissions, form fields, attachments and fonts |
| 🧾 **Safe saves** | Changes are appended as incremental updates: the original bytes stay untouched, so earlier signatures remain valid |

Undo/redo, hot exit and *Save As* work through VS Code itself. The interface follows your color
theme and is available in English and Portuguese.

## Getting started

1. Install Inkseal and open any `.pdf` file: it opens in the Inkseal editor
   (or right-click a PDF → **Open with Inkseal**).
2. Pick a tool from the toolbar, mark up the document and save with `Ctrl/Cmd+S`.
3. To merge files, drag PDFs or images from Finder onto the thumbnail panel (or right-click them in the
   VS Code Explorer → **Insert into Open PDF**). Drag thumbnails to reorder pages.
4. To sign with a certificate, press **Sign** (or run **Inkseal: Sign with Digital Certificate…**),
   draw the signature box on the page or choose *Invisible*, then pick your `.pfx` file and type its
   password.

### Shortcuts

| Key | Action |
|---|---|
| `V` · `H` | Select · pan |
| `T` · `N` · `P` | Text box · note · pen |
| `Del` / `Backspace` | Delete the selected annotation |
| Arrow keys (`Shift` = 10 pt) | Nudge the selected annotation |
| `Shift` while drawing | Square, circle or 45° line |
| `Ctrl/Cmd` + wheel | Zoom |
| `Cmd/Ctrl+F` · `Enter` / `Shift+Enter` | Find · next / previous match |
| `Del` in the thumbnail panel | Delete the selected pages |
| `Esc` | Cancel the current tool or selection |

## Digital signatures

- **Format:** PAdES baseline (`ETSI.CAdES.detached`) with the `signing-certificate-v2` attribute,
  SHA-256 and RSA or ECDSA keys.
- **ICP-Brasil (Brazilian Public Key Infrastructure):** for ICP-Brasil certificates Inkseal embeds the
  **PA_PAdES_AD_RB v1.3** signature policy by default. You can switch to AD-RT (which requires an
  ICP-Brasil accredited time-stamping authority) or to no policy in the settings. Check legal validity
  at [validar.iti.gov.br](https://validar.iti.gov.br).
- **Timestamp:** set `inkseal.signature.timestampUrl` to any RFC 3161 time-stamping authority (TSA),
  for example `http://timestamp.digicert.com`, to add a trusted signing time (PAdES B-T).
- **Several signers:** each signature is an incremental update, so the second signer keeps the first
  signature valid.
- **Best practice:** annotate first and sign last. Comments added after signing do not break the
  signatures, but some validators report changes made after signing.
- **Privacy:** the certificate never leaves your machine. The password is asked every time, unless
  you enable `inkseal.signature.rememberPassword`, which stores it in the operating system keychain
  through VS Code's secret storage.

## Settings

| Setting | Default | Description |
|---|---|---|
| `inkseal.author` | OS user name | Author written into new annotations and replies |
| `inkseal.colors` | 6 presets | Color presets offered by the tools |
| `inkseal.signature.certificatePath` | — | Path to your `.pfx`/`.p12` certificate |
| `inkseal.signature.policy` | `auto` | `auto`, `icp-brasil-ad-rb`, `icp-brasil-ad-rt` or `none` |
| `inkseal.signature.timestampUrl` | — | RFC 3161 timestamp server |
| `inkseal.signature.reason` / `.location` | — | Default reason and location |
| `inkseal.selectionToolbar` | `true` | Floating toolbar next to selected text |
| `inkseal.signature.rememberPassword` | `false` | Keep the certificate password in the OS keychain |

## Em português

O Inkseal é uma extensão do VS Code para revisar e assinar PDFs. Com ela você destaca, comenta,
responde, define o status de revisão, desenha, escreve, insere imagens, coloca a assinatura
manuscrita e assina com certificado digital A1 da Infraestrutura de Chaves Públicas Brasileira
(ICP-Brasil, arquivo `.pfx`) no padrão de assinatura avançada de PDF (PAdES, *PDF Advanced Electronic
Signatures*) com a política AD-RB. A interface fica em português quando o VS Code está em português.

## Development

```bash
npm install
npm run build        # or: npm run watch
npm test             # core round-trip and signing tests
npm run package      # builds inkseal-x.y.z.vsix
```

Press `F5` in VS Code (or run `code --extensionDevelopmentPath=.`) to try the extension.
The code is split into:

- `src/pdf` — annotation import/export, appearance streams and the incremental update writer
  (built on [pdf-lib](https://github.com/Hopding/pdf-lib))
- `src/sign` — PKCS#12 loading, CMS/CAdES, RFC 3161 timestamps and signature verification
- `src/editor` — the VS Code custom editor
- `webview` — the viewer and tools (rendering by [PDF.js](https://mozilla.github.io/pdf.js/))

Contributions are welcome: open an issue or a pull request.

## License

[MIT](LICENSE). PDF.js is Apache-2.0, pdf-lib is MIT and node-forge is BSD-3-Clause.
