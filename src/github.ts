import * as vscode from 'vscode';

export class GitHub {
  token = '';
  login = '';
  fullName = '';
  userId = 0;

  async signIn(): Promise<void> {
    const session = await vscode.authentication.getSession('github', ['repo'], { createIfNone: true });
    this.token = session.accessToken;
    const { status, data } = await this.api('GET', '/user');
    if (status !== 200) { throw new Error('Could not read your GitHub profile.'); }
    this.login = data.login;
    this.fullName = data.name || data.login;
    this.userId = data.id;
  }

  private async api(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
    const res = await fetch('https://api.github.com' + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'repo-forge-vscode',
        'Content-Type': 'application/json'
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let data: any;
    try { data = text ? JSON.parse(text) : undefined; } catch { data = text; }
    return { status: res.status, data };
  }

  async isNameAvailable(name: string): Promise<boolean> {
    const { status } = await this.api('GET', `/repos/${this.login}/${encodeURIComponent(name)}`);
    return status === 404;
  }

  async createRepo(o: { name: string; description: string; isPrivate: boolean }): Promise<{ htmlUrl: string; cloneUrl: string; branch: string }> {
    const { status, data } = await this.api('POST', '/user/repos', {
      name: o.name,
      description: o.description || undefined,
      private: o.isPrivate,
      auto_init: false
    });
    if (status === 422) {
      throw new Error(`A repository named "${o.name}" already exists on your account (or the name is invalid).`);
    }
    if (status !== 201) {
      throw new Error(`GitHub refused to create the repo (${status}): ${data?.message ?? 'unknown error'}`);
    }
    return { htmlUrl: data.html_url, cloneUrl: data.clone_url, branch: data.default_branch || 'main' };
  }

  async setTopics(name: string, topics: string[]): Promise<void> {
    if (!topics.length) { return; }
    await this.api('PUT', `/repos/${this.login}/${name}/topics`, { names: topics });
  }

  async putFile(repo: string, filePath: string, content: string, message: string): Promise<void> {
    const { status, data } = await this.api('PUT', `/repos/${this.login}/${repo}/contents/${filePath}`, {
      message,
      content: Buffer.from(content, 'utf8').toString('base64')
    });
    if (status !== 201 && status !== 200) {
      throw new Error(`Could not add ${filePath} (${status}): ${data?.message ?? 'unknown error'}`);
    }
  }

  async licenseText(key: string): Promise<string | undefined> {
    const { status, data } = await this.api('GET', `/licenses/${key}`);
    if (status !== 200) { return undefined; }
    return String(data.body)
      .replace(/\[year\]|<year>/g, String(new Date().getFullYear()))
      .replace(/\[fullname\]|<name of author>|<copyright holders>/g, this.fullName);
  }

  async gitignoreText(template: string): Promise<string | undefined> {
    const { status, data } = await this.api('GET', `/gitignore/templates/${encodeURIComponent(template)}`);
    return status === 200 ? String(data.source) : undefined;
  }
}
