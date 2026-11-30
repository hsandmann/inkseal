import type { Annotation, DocInfo } from '../shared/model';

const LABELS = {
  pt: { highlight: 'Destaque', underline: 'Sublinhado', strikeout: 'Tachado', squiggly: 'Ondulado', ink: 'Desenho', square: 'Retângulo', circle: 'Elipse', line: 'Linha', freetext: 'Caixa de texto', note: 'Nota', image: 'Imagem', signature: 'Assinatura manuscrita', page: 'Página', title: 'Comentários', none: 'Nenhum comentário ou anotação.', status: { None: 'Nenhum', Accepted: 'Aceito', Rejected: 'Rejeitado', Cancelled: 'Cancelado', Completed: 'Concluído' }, sigs: 'Assinaturas digitais', intact: 'íntegra', broken: 'inválida', signedBy: 'assinado por', reply: 'Resposta' },
  en: { highlight: 'Highlight', underline: 'Underline', strikeout: 'Strikeout', squiggly: 'Squiggly', ink: 'Drawing', square: 'Rectangle', circle: 'Ellipse', line: 'Line', freetext: 'Text box', note: 'Note', image: 'Image', signature: 'Handwritten signature', page: 'Page', title: 'Comments', none: 'No comments or annotations.', status: { None: 'None', Accepted: 'Accepted', Rejected: 'Rejected', Cancelled: 'Cancelled', Completed: 'Completed' }, sigs: 'Digital signatures', intact: 'intact', broken: 'invalid', signedBy: 'signed by', reply: 'Reply' },
};

export function commentsMarkdown(file: string, anns: Annotation[], info: DocInfo, locale: 'pt' | 'en'): string {
  const L = LABELS[locale];
  const out: string[] = [`# ${L.title}: ${file}`, ''];
  const sorted = anns.slice().sort((a, b) => a.page - b.page || b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0]);
  if (!sorted.length) out.push(L.none, '');
  let page = -1;
  for (const a of sorted) {
    if (a.page !== page) {
      page = a.page;
      out.push(`## ${L.page} ${page + 1}`, '');
    }
    const kind = a.type === 'image' && a.signature ? L.signature : L[a.type];
    const status = a.statuses.length ? ` · **${L.status[a.statuses[a.statuses.length - 1].state]}**` : '';
    out.push(`- **${kind}** — ${a.author || '?'}, ${new Date(a.date).toLocaleString(locale === 'pt' ? 'pt-BR' : 'en')}${status}`);
    if (a.quote) out.push(`  > ${a.quote.replace(/\s+/g, ' ').trim()}`);
    const text = a.type === 'freetext' ? a.text : a.contents;
    if (text) out.push(...text.split('\n').map((l) => `  ${l}`));
    for (const r of a.replies) out.push(`  - *${r.author}*: ${r.contents.replace(/\n/g, ' ')}`);
    out.push('');
  }
  if (info.signatures.length) {
    out.push(`## ${L.sigs}`, '');
    for (const s of info.signatures) out.push(`- ${s.field}: ${L.signedBy} **${s.signer}** (${s.signedAt ? new Date(s.signedAt).toLocaleString() : '?'}) — ${s.intact ? L.intact : L.broken}`);
    out.push('');
  }
  return out.join('\n');
}
