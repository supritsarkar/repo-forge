import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';

const run = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run('git', args, { cwd, maxBuffer: 10 * 1024 * 1024 });
    return stdout.trim();
  } catch (e: any) {
    throw new Error(`git ${args[0]} failed: ${(e.stderr || e.message || '').toString().trim()}`);
  }
}

/** Initialises (if needed), commits and pushes a local folder to a freshly created GitHub repo. */
export async function publishFolder(opts: {
  folder: string; remoteUrl: string; token: string; branch: string; userName: string; userEmail: string;
}): Promise<void> {
  const { folder, remoteUrl, token, branch } = opts;
  if (!fs.existsSync(path.join(folder, '.git'))) {
    await git(folder, ['init']);
  }
  // Use identity flags only if the user has none configured.
  let ident: string[] = [];
  try {
    const email = await git(folder, ['config', 'user.email']);
    if (!email) { throw new Error('none'); }
  } catch {
    ident = ['-c', `user.name=${opts.userName}`, '-c', `user.email=${opts.userEmail}`];
  }
  await git(folder, ['add', '-A']);
  const dirty = await git(folder, ['status', '--porcelain']);
  if (dirty) {
    await git(folder, [...ident, 'commit', '-m', 'Initial commit']);
  }
  await git(folder, ['branch', '-M', branch]);
  try {
    await git(folder, ['remote', 'add', 'origin', remoteUrl]);
  } catch {
    await git(folder, ['remote', 'set-url', 'origin', remoteUrl]);
  }
  // The token is passed for this one command only and is never written to .git/config.
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  await git(folder, ['-c', `http.extraheader=AUTHORIZATION: basic ${basic}`, 'push', '-u', 'origin', branch]);
}
