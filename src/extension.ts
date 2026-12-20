import * as vscode from 'vscode';
import { AI } from './ai';
import { SidebarProvider } from './sidebar';

export function activate(context: vscode.ExtensionContext) {
  const ai = new AI(context.secrets);
  const provider = new SidebarProvider(context, ai);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true }
    }),
    vscode.commands.registerCommand('repoForge.newRepo', () =>
      vscode.commands.executeCommand('repoForge.sidebar.focus')
    ),
    vscode.commands.registerCommand('repoForge.setApiKey', async () => {
      if (await ai.promptForKey()) {
        vscode.window.showInformationMessage('Repo Forge: Anthropic API key saved. AI features are on.');
      }
      provider.refresh();
    }),
    vscode.commands.registerCommand('repoForge.clearApiKey', async () => {
      await ai.clearKey();
      vscode.window.showInformationMessage('Repo Forge: Anthropic API key removed.');
      provider.refresh();
    })
  );
}

export function deactivate() {}
