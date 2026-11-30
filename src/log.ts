import * as vscode from 'vscode';

let channel: vscode.OutputChannel | undefined;

export function log(msg: string) {
  channel ??= vscode.window.createOutputChannel('Inkseal');
  channel.appendLine(`[${new Date().toLocaleTimeString()}] ${msg}`);
}

export function showLog() {
  channel ??= vscode.window.createOutputChannel('Inkseal');
  channel.show(true);
}
