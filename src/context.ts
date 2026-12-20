import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

const EXCLUDE = '{**/node_modules/**,**/.git/**,**/out/**,**/dist/**,**/build/**,**/.next/**,**/venv/**,**/.venv/**,**/__pycache__/**,**/target/**}';
const MANIFESTS = ['package.json', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'composer.json', 'Gemfile', 'pubspec.yaml'];

/** Summarises an open folder (file tree + manifests) so the AI can tailor its output. */
export async function workspaceContext(folder?: vscode.WorkspaceFolder): Promise<string> {
  if (!folder) { return ''; }
  const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*'), EXCLUDE, 150);
  const files = uris.map(u => path.relative(folder.uri.fsPath, u.fsPath).split(path.sep).join('/')).sort();
  let out = 'File tree (up to 150 files):\n' + files.join('\n');
  for (const m of MANIFESTS) {
    const p = path.join(folder.uri.fsPath, m);
    if (fs.existsSync(p)) {
      out += `\n\n--- ${m} ---\n` + fs.readFileSync(p, 'utf8').slice(0, 1500);
    }
  }
  return out;
}
