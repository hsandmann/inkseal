import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'fs';

const args = new Set(process.argv.slice(2));
const production = args.has('--production');
const watch = args.has('--watch');

function copyAssets() {
  mkdirSync('dist/pdfjs', { recursive: true });
  cpSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'dist/pdfjs/pdf.worker.min.mjs');
  cpSync('node_modules/pdfjs-dist/cmaps', 'dist/pdfjs/cmaps', { recursive: true });
  cpSync('node_modules/pdfjs-dist/standard_fonts', 'dist/pdfjs/standard_fonts', { recursive: true });
  cpSync('node_modules/pdfjs-dist/wasm', 'dist/pdfjs/wasm', { recursive: true });
  cpSync('node_modules/@vscode/codicons/dist/codicon.css', 'dist/codicon.css');
  cpSync('node_modules/@vscode/codicons/dist/codicon.ttf', 'dist/codicon.ttf');
}

const common = { bundle: true, minify: production, sourcemap: !production, logLevel: 'warning', legalComments: 'none' };

const builds = [
  { ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'] },
  { ...common, entryPoints: ['webview/main.ts'], outfile: 'dist/webview.js', platform: 'browser', format: 'esm', target: 'chrome120', loader: { '.css': 'text' } },
];
if (args.has('--tests')) {
  for (const t of ['core', 'sign', 'pfx', 'info', 'pages']) builds.push({ ...common, minify: false, entryPoints: [`test/${t}.test.ts`], outfile: `test/out/${t}.test.js`, platform: 'node', format: 'cjs' });
}

if (production) rmSync('dist', { recursive: true, force: true });
copyAssets();
if (watch) {
  for (const b of builds) await (await esbuild.context(b)).watch();
  console.log('watching…');
} else {
  await Promise.all(builds.map((b) => esbuild.build(b)));
}
