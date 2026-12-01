// Regenerates THIRD-PARTY-NOTICES.md from the licenses of the packages bundled into dist/.
import { readFileSync, readdirSync, writeFileSync } from 'fs';
const pkgs = [
  ['pdfjs-dist', 'Rendering, text layer and search (bundled, with its worker, CMaps and standard fonts)'],
  ['pdf-lib', 'Reading and writing PDF structure'],
  ['@pdf-lib/standard-fonts', 'Dependency of pdf-lib'],
  ['@pdf-lib/upng', 'Dependency of pdf-lib'],
  ['pako', 'Dependency of pdf-lib'],
  ['tslib', 'Dependency of pdf-lib'],
  ['node-forge', 'PKCS#12 certificate loading (used under the BSD-3-Clause option)'],
  ['@vscode/codicons', 'Icon font'],
];
let out = '# Third-party notices\n\nInkseal is MIT-licensed. It bundles the following open-source software, each under its own license.\n';
for (const [name, use] of pkgs) {
  const dir = `node_modules/${name}`;
  const pj = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
  const files = readdirSync(dir).filter((f) => /^(license|licence|notice)/i.test(f) && !/code/i.test(f)).sort();
  out += `\n---\n\n## ${name} ${pj.version}\n\n${use}. License: ${pj.license}. ${pj.homepage ?? (pj.repository?.url ?? pj.repository ?? '')}\n`;
  for (const f of files) out += `\n\`\`\`text\n${readFileSync(`${dir}/${f}`, 'utf8').trim()}\n\`\`\`\n`;
}
writeFileSync('THIRD-PARTY-NOTICES.md', out);
console.log('THIRD-PARTY-NOTICES.md', out.length, 'chars');
