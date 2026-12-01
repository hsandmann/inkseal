import * as vscode from 'vscode';
import { InksealEditorProvider } from './editor/provider';
import { CredentialStore } from './editor/credentials';
import { t } from './i18n';
import { showLog } from './log';

export function activate(ctx: vscode.ExtensionContext) {
  const creds = new CredentialStore(ctx);
  const provider = new InksealEditorProvider(ctx, creds);

  ctx.subscriptions.push(
    vscode.window.registerCustomEditorProvider(InksealEditorProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: false,
    }),
    vscode.commands.registerCommand('inkseal.signWithCertificate', () => provider.startSigning()),
    vscode.commands.registerCommand('inkseal.chooseCertificate', () => creds.chooseCertificate()),
    vscode.commands.registerCommand('inkseal.testCertificate', () => provider.testCertificate()),
    vscode.commands.registerCommand('inkseal.showLog', () => showLog()),
    vscode.commands.registerCommand('inkseal.forgetPassword', async () => {
      await creds.forgetPasswords();
      vscode.window.showInformationMessage(t('passwordForgotten'));
    }),
    vscode.commands.registerCommand('inkseal.exportComments', () => provider.exportComments()),
    vscode.commands.registerCommand('inkseal.openWithInkseal', (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) vscode.commands.executeCommand('vscode.openWith', target, InksealEditorProvider.viewType);
    }),
    vscode.commands.registerCommand('inkseal.find', () => provider.find()),
    vscode.commands.registerCommand('inkseal.insertIntoActive', (uri?: vscode.Uri, uris?: vscode.Uri[]) => {
      const list = uris?.length ? uris : uri ? [uri] : [];
      if (list.length) provider.insertFiles(list);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('inkseal')) provider.refreshSettings();
    }),
  );
}

export function deactivate() {}
