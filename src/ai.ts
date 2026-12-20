import * as vscode from 'vscode';

const KEY = 'repoForge.anthropicKey';

export const LICENSES = ['mit', 'apache-2.0', 'gpl-3.0', 'agpl-3.0', 'bsd-3-clause', 'mpl-2.0', 'unlicense'] as const;
export const GITIGNORES = ['Node', 'Python', 'Java', 'Go', 'Rust', 'C++', 'CSharp', 'Ruby', 'Swift', 'Dart', 'Unity', 'Terraform', 'Android'] as const;

export interface Suggestions {
  names: string[];
  description: string;
  topics: string[];
  license: string;
  gitignore: string;
}

export class AI {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  async hasKey(): Promise<boolean> {
    return !!(await this.secrets.get(KEY));
  }

  async promptForKey(): Promise<boolean> {
    const value = await vscode.window.showInputBox({
      title: 'Anthropic API key',
      prompt: 'Stored securely in VS Code SecretStorage. Get a key at console.anthropic.com',
      password: true,
      ignoreFocusOut: true,
      placeHolder: 'sk-ant-...'
    });
    if (!value) { return false; }
    await this.secrets.store(KEY, value.trim());
    return true;
  }

  async clearKey(): Promise<void> {
    await this.secrets.delete(KEY);
  }

  private async call(system: string, user: string, maxTokens: number): Promise<string> {
    const key = await this.secrets.get(KEY);
    if (!key) { throw new Error('No Anthropic API key set.'); }
    const model = vscode.workspace.getConfiguration('repoForge').get<string>('model') || 'claude-sonnet-5-5';
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content: user }]
      })
    });
    if (!res.ok) {
      throw new Error(`Anthropic API ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
    return (data.content ?? []).filter(b => b.type === 'text').map(b => b.text ?? '').join('');
  }

  async suggest(idea: string, context: string): Promise<Suggestions> {
    const system =
      'You help developers set up new GitHub repositories. Reply with ONLY a JSON object, no prose, no code fences.';
    const user = [
      `Project idea: ${idea || '(not given; infer from the project files)'}`,
      context ? `\nProject files and manifests:\n${context}` : '',
      '',
      'Return JSON with exactly these keys:',
      '{',
      '  "names": 6 short, memorable, lowercase kebab-case repo names (max 30 chars each, letters/digits/hyphens only),',
      '  "description": one clear sentence for the GitHub description (max 120 chars, no trailing period needed),',
      '  "topics": up to 6 lowercase GitHub topics (hyphens allowed, no spaces),',
      `  "license": one of ${JSON.stringify(LICENSES)},`,
      `  "gitignore": the best match from ${JSON.stringify(GITIGNORES)}, or "none"`,
      '}'
    ].join('\n');
    const raw = await this.call(system, user, 700);
    const j = parseJson(raw) as Partial<Suggestions>;
    const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    return {
      names: (j.names ?? []).map(n => clean(String(n))).filter(Boolean).slice(0, 8),
      description: String(j.description ?? '').slice(0, 300),
      topics: (j.topics ?? []).map(t => clean(String(t))).filter(Boolean).slice(0, 10),
      license: (LICENSES as readonly string[]).includes(String(j.license)) ? String(j.license) : 'mit',
      gitignore: (GITIGNORES as readonly string[]).includes(String(j.gitignore)) ? String(j.gitignore) : 'none'
    };
  }

  async readme(o: { name: string; description: string; idea: string; topics: string[]; license: string; context: string }): Promise<string> {
    const system =
      'You are an experienced open-source maintainer writing a README.md. Be accurate and concise. ' +
      'Only describe features and commands that follow from the information given; where details are unknown, ' +
      'write sensible placeholders clearly marked. Return ONLY the Markdown, with no surrounding code fence.';
    const user = [
      `Repository: ${o.name}`,
      `Description: ${o.description || '(none)'}`,
      `Idea / notes: ${o.idea || '(none)'}`,
      `Topics: ${o.topics.join(', ') || '(none)'}`,
      `License: ${o.license}`,
      o.context ? `\nProject files and manifests:\n${o.context}` : '',
      '',
      'Include: title with one-line pitch, Features, Installation, Usage (with a code example if the stack is clear), ' +
        'Project structure (only if file info is given), Contributing, License.'
    ].join('\n');
    const out = await this.call(system, user, 2500);
    return out.replace(/^```(?:markdown|md)?\s*\n/i, '').replace(/\n```\s*$/, '').trim() + '\n';
  }
}

function parseJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) { throw new Error('AI returned an unexpected response.'); }
  return JSON.parse(text.slice(start, end + 1));
}
