import * as vscode from 'vscode';

const pt = {
  encrypted: 'Este PDF é protegido por senha/criptografia: o Inkseal abre em modo somente leitura.',
  saveFailed: 'Falha ao salvar o PDF: {0}',
  loadFailed: 'Falha ao abrir o PDF: {0}',
  unsavedBeforeSign: 'O documento tem alterações não salvas. Salvar antes de assinar?',
  saveAndSign: 'Salvar e assinar',
  pickCert: 'Escolha seu certificado digital (.pfx / .p12)',
  pickCertButton: 'Usar este certificado',
  noCertificate: 'Escolha o arquivo do certificado (.pfx / .p12).',
  showLog: 'Ver log',
  certTest: 'Certificado OK: {0} — emissor {1} — válido até {2}{3}',
  certFilter: 'Certificado digital',
  rememberCertPath: 'Usar este certificado nas próximas assinaturas?',
  yes: 'Sim',
  no: 'Não',
  password: 'Senha do certificado {0}',
  wrongPassword: 'Senha incorreta. Tente de novo.',
  expired: 'O certificado de {0} venceu em {1}.',
  confirmSign: 'Assinar como {0}{1}?\nEmissor: {2}\nPolítica: {3}{4}',
  sign: 'Assinar',
  signing: 'Assinando o documento…',
  signed: 'Documento assinado por {0}.',
  signFailed: 'Não foi possível assinar: {0}',
  policyIcp: 'ICP-Brasil {0}',
  policyNone: 'PAdES (sem política)',
  withTimestamp: '\nCarimbo do tempo: {0}',
  passwordForgotten: 'Senhas salvas do certificado foram apagadas.',
  noActive: 'Abra um PDF no Inkseal primeiro.',
  pickImage: 'Escolher imagem',
  imageFilter: 'Imagens',
  commentsTitle: 'Comentários — {0}',
  noComments: 'Nenhum comentário ou anotação.',
  page: 'Página',
  readOnly: 'Documento somente leitura',
  fileChanged: 'O arquivo foi alterado fora do VS Code e recarregado.',
};

const en: typeof pt = {
  encrypted: 'This PDF is password-protected/encrypted: Inkseal opens it read-only.',
  saveFailed: 'Could not save the PDF: {0}',
  loadFailed: 'Could not open the PDF: {0}',
  unsavedBeforeSign: 'The document has unsaved changes. Save before signing?',
  saveAndSign: 'Save and sign',
  pickCert: 'Choose your digital certificate (.pfx / .p12)',
  pickCertButton: 'Use this certificate',
  noCertificate: 'Choose the certificate file (.pfx / .p12).',
  showLog: 'Show log',
  certTest: 'Certificate OK: {0} — issuer {1} — valid until {2}{3}',
  certFilter: 'Digital certificate',
  rememberCertPath: 'Use this certificate for future signatures?',
  yes: 'Yes',
  no: 'No',
  password: 'Password for certificate {0}',
  wrongPassword: 'Wrong password. Try again.',
  expired: 'The certificate of {0} expired on {1}.',
  confirmSign: 'Sign as {0}{1}?\nIssuer: {2}\nPolicy: {3}{4}',
  sign: 'Sign',
  signing: 'Signing the document…',
  signed: 'Document signed by {0}.',
  signFailed: 'Could not sign: {0}',
  policyIcp: 'ICP-Brasil {0}',
  policyNone: 'PAdES (no policy)',
  withTimestamp: '\nTimestamp: {0}',
  passwordForgotten: 'Saved certificate passwords were cleared.',
  noActive: 'Open a PDF with Inkseal first.',
  pickImage: 'Choose image',
  imageFilter: 'Images',
  commentsTitle: 'Comments — {0}',
  noComments: 'No comments or annotations.',
  page: 'Page',
  readOnly: 'Read-only document',
  fileChanged: 'The file changed outside VS Code and was reloaded.',
};

export type MsgKey = keyof typeof pt;

export function locale(): 'pt' | 'en' {
  return vscode.env.language.toLowerCase().startsWith('pt') ? 'pt' : 'en';
}

export function t(key: MsgKey, ...args: (string | number)[]): string {
  const s = (locale() === 'pt' ? pt : en)[key];
  return s.replace(/\{(\d+)\}/g, (_, i) => String(args[+i] ?? ''));
}
