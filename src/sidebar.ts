import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { AI } from './ai';
import { GitHub } from './github';
import { publishFolder } from './publish';
import { workspaceContext } from './context';

interface CreatePayload {
  idea: string;
  name: string;
  description: string;
  topics: string;
  isPrivate: boolean;
  readme: boolean;
  aiReadme: boolean;
  gitignore: string; // 'none' | 'auto' | template name
  license: string;   // 'none' | 'auto' | license key
  useFolder: boolean;
}

export class SidebarProvider implements vscode.WebviewViewProvider {
  static readonly viewType = 'repoForge.sidebar';
  private view?: vscode.WebviewView;
  private gh?: GitHub;

  constructor(private readonly ctx: vscode.ExtensionContext, private readonly ai: AI) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this.html(view.webview, media);
    view.webview.onDidReceiveMessage(m => this.onMessage(m));
  }

  async refresh(): Promise<void> {
    await this.pushState();
  }

  private post(msg: unknown) {
    this.view?.webview.postMessage(msg);
  }

  private async pushState() {
    const folder = vscode.workspace.workspaceFolders?.[0];
    this.post({
      type: 'state',
      hasKey: await this.ai.hasKey(),
      hasFolder: !!folder,
      folderName: folder?.name ?? '',
      defaultPrivate: vscode.workspace.getConfiguration('repoForge').get('defaultVisibility') !== 'public'
    });
  }

  private async github(): Promise<GitHub> {
    if (!this.gh || !this.gh.token) {
      this.gh = new GitHub();
      await this.gh.signIn();
    }
    return this.gh;
  }

  private async onMessage(m: any) {
    try {
      switch (m.type) {
        case 'ready': return await this.pushState();
        case 'setKey':
          if (await this.ai.promptForKey()) { await this.pushState(); }
          return;
        case 'suggest': return await this.suggest(String(m.idea ?? ''), !!m.useFolder);
        case 'checkName': return await this.checkName(String(m.name ?? ''));
        case 'create': return await this.create(m.payload as CreatePayload);
      }
    } catch (e: any) {
      this.post({ type: 'error', text: e?.message ?? String(e) });
    }
  }

  private async checkName(name: string) {
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) {
      return this.post({ type: 'nameStatus', name, available: null });
    }
    const gh = await this.github();
    this.post({ type: 'nameStatus', name, available: await gh.isNameAvailable(name) });
  }

  private async suggest(idea: string, useFolder: boolean) {
    const folder = useFolder ? vscode.workspace.workspaceFolders?.[0] : undefined;
    const context = await workspaceContext(folder);
    if (!idea.trim() && !context) {
      throw new Error('Describe your idea first (or open a folder and tick "publish open folder").');
    }
    this.post({ type: 'progress', text: '✨ Thinking…' });
    const s = await this.ai.suggest(idea, context);
    // Drop names that are already taken so every chip is usable.
    const gh = await this.github();
    const free: string[] = [];
    for (const n of s.names) {
      if (await gh.isNameAvailable(n)) { free.push(n); }
    }
    this.post({ type: 'suggestions', ...s, names: free.length ? free : s.names });
    this.post({ type: 'progress', text: '' });
  }

  private async create(p: CreatePayload) {
    const progress = (text: string) => this.post({ type: 'progress', text });
    const name = p.name.trim();
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) {
      throw new Error('Names can only contain letters, numbers, ".", "-" and "_".');
    }
    progress('Signing in to GitHub…');
    const gh = await this.github();

    const folder = p.useFolder ? vscode.workspace.workspaceFolders?.[0] : undefined;
    const context = await workspaceContext(folder);
    const aiOn = await this.ai.hasKey();
    let { license, gitignore } = p;
    let topics = p.topics.split(',').map(t => t.trim().toLowerCase()).filter(Boolean);

    if (aiOn && (license === 'auto' || gitignore === 'auto')) {
      progress('✨ Picking .gitignore and license…');
      try {
        const s = await this.ai.suggest(p.idea || p.description, context);
        if (license === 'auto') { license = s.license; }
        if (gitignore === 'auto') { gitignore = s.gitignore; }
        if (!topics.length) { topics = s.topics; }
      } catch (e: any) {
        progress(`AI unavailable (${e.message}). Continuing without it…`);
      }
    }
    if (license === 'auto') { license = 'none'; }
    if (gitignore === 'auto') { gitignore = 'none'; }

    progress('Creating repository…');
    const repo = await gh.createRepo({ name, description: p.description.trim().slice(0, 350), isPrivate: p.isPrivate });
    await gh.setTopics(name, topics).catch(() => undefined);

    // Collect starter files.
    const files: Array<{ path: string; content: string }> = [];
    if (p.readme) {
      let content: string | undefined;
      if (p.aiReadme && aiOn) {
        progress('✨ Writing README…');
        try {
          content = await this.ai.readme({
            name, description: p.description, idea: p.idea, topics,
            license: license === 'none' ? 'not specified' : license, context
          });
        } catch (e: any) {
          progress(`AI README failed (${e.message}). Using a basic one…`);
        }
      }
      files.push({ path: 'README.md', content: content ?? basicReadme(name, p.description, license) });
    }
    if (gitignore !== 'none') {
      const text = await gh.gitignoreText(gitignore);
      if (text) { files.push({ path: '.gitignore', content: text }); }
    }
    if (license !== 'none') {
      const text = await gh.licenseText(license);
      if (text) { files.push({ path: 'LICENSE', content: text }); }
    }

    if (folder) {
      // Publish the open folder: write missing starter files locally, then push everything.
      for (const f of files) {
        const target = path.join(folder.uri.fsPath, f.path);
        if (!fs.existsSync(target)) { fs.writeFileSync(target, f.content, 'utf8'); }
      }
      progress('Pushing your folder to GitHub…');
      await publishFolder({
        folder: folder.uri.fsPath,
        remoteUrl: repo.cloneUrl,
        token: gh.token,
        branch: repo.branch,
        userName: gh.fullName,
        userEmail: `${gh.userId}+${gh.login}@users.noreply.github.com`
      });
    } else {
      for (const f of files) {
        progress(`Adding ${f.path}…`);
        await gh.putFile(name, f.path, f.content, `Add ${f.path}`);
      }
    }

    this.post({ type: 'done', url: repo.htmlUrl });
    const buttons = folder ? ['Open on GitHub'] : ['Open on GitHub', 'Clone'];
    const pick = await vscode.window.showInformationMessage(`Created ${gh.login}/${name} ✓`, ...buttons);
    if (pick === 'Open on GitHub') { vscode.env.openExternal(vscode.Uri.parse(repo.htmlUrl)); }
    if (pick === 'Clone') { vscode.commands.executeCommand('git.clone', repo.cloneUrl); }
  }

  private html(webview: vscode.Webview, media: vscode.Uri): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const css = webview.asWebviewUri(vscode.Uri.joinPath(media, 'main.css'));
    const js = webview.asWebviewUri(vscode.Uri.joinPath(media, 'main.js'));
    const gitignores = ['Node', 'Python', 'Java', 'Go', 'Rust', 'C++', 'CSharp', 'Ruby', 'Swift', 'Dart', 'Unity', 'Terraform', 'Android']
      .map(g => `<option value="${g}">${g}</option>`).join('');
    const licenses: Array<[string, string]> = [
      ['mit', 'MIT'], ['apache-2.0', 'Apache 2.0'], ['gpl-3.0', 'GPL 3.0'], ['agpl-3.0', 'AGPL 3.0'],
      ['bsd-3-clause', 'BSD 3-Clause'], ['mpl-2.0', 'MPL 2.0'], ['unlicense', 'Unlicense']
    ];
    const licenseOpts = licenses.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');

    return /* html */ `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${css}" rel="stylesheet">
</head><body>
  <div id="aiBanner" class="banner"></div>

  <label for="idea">What are you building?</label>
  <textarea id="idea" rows="3" placeholder="e.g. A CLI that turns markdown notes into slide decks"></textarea>
  <button id="suggest" class="secondary">✨ Suggest name, description &amp; setup</button>
  <div id="chips" class="chips"></div>

  <label for="name">Repository name</label>
  <input id="name" type="text" spellcheck="false" placeholder="my-awesome-project">
  <div id="nameHint" class="hint"></div>

  <label for="description">Description <span class="muted">(optional)</span></label>
  <input id="description" type="text" maxlength="350">

  <label for="topics">Topics <span class="muted">(comma separated)</span></label>
  <input id="topics" type="text" spellcheck="false">

  <fieldset>
    <legend>Visibility</legend>
    <label class="check"><input type="radio" name="vis" value="private" checked> 🔒 Private</label>
    <label class="check"><input type="radio" name="vis" value="public"> 🌍 Public</label>
  </fieldset>

  <label class="check"><input type="checkbox" id="readme" checked> Add a README</label>
  <label class="check indent"><input type="checkbox" id="aiReadme"> ✨ Write it with AI</label>

  <label for="gitignore">.gitignore</label>
  <select id="gitignore"><option value="none">None</option><option value="auto">✨ Auto (AI picks)</option>${gitignores}</select>

  <label for="license">License</label>
  <select id="license"><option value="none">None</option><option value="auto">✨ Auto (AI picks)</option>${licenseOpts}</select>

  <div id="folderRow" hidden>
    <label class="check"><input type="checkbox" id="useFolder"> <span id="folderLabel"></span></label>
  </div>

  <button id="create" class="primary">Create repository</button>
  <div id="status" role="status"></div>

  <script nonce="${nonce}" src="${js}"></script>
</body></html>`;
  }
}

function basicReadme(name: string, description: string, license: string): string {
  return [
    `# ${name}`,
    '',
    description || 'TODO: describe this project.',
    '',
    '## Getting started',
    '',
    '```bash',
    `git clone <this repo>`,
    `cd ${name}`,
    '```',
    '',
    license !== 'none' ? `## License\n\nSee [LICENSE](LICENSE).\n` : ''
  ].join('\n');
}
