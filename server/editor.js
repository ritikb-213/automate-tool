/* Opens a project folder in Visual Studio Code. VS Code reuses the window if that folder is already open.
   Several ways are tried, one after the other, until one works. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import spawn from 'cross-spawn';

const uriFor = (folder) => `vscode://file/${encodeURI(path.resolve(folder).replace(/\\/g, '/').replace(/^\/?/, '/'))}`;

/** Every place VS Code is usually found, most likely first. Your own path (VSCODE_PATH in .env) comes first. */
export function vsCodeCandidates(env = process.env, platform = process.platform) {
  const list = [];
  const add = (kind, file, extra = {}) => file && list.push({ kind, file, ...extra });
  const own = env.VSCODE_PATH;
  if (own) add(/\.(cmd|bat)$/i.test(own) || !/\.exe$/i.test(own) ? 'cli' : 'exe', own, { label: 'VSCODE_PATH from .env' });
  if (platform === 'win32') {
    const roots = [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.ProgramW6432].filter(Boolean);
    for (const root of roots) {
      add('exe', path.join(root, 'Microsoft VS Code', 'Code.exe'), { label: 'Code.exe' });
      add('cli', path.join(root, 'Microsoft VS Code', 'bin', 'code.cmd'), { label: 'code.cmd' });
    }
    for (const root of roots.slice(0, 2)) add('exe', path.join(root, 'Microsoft VS Code Insiders', 'Code - Insiders.exe'), { label: 'VS Code Insiders' });
    add('cli', 'code', { label: 'the "code" command', onPath: true });
    add('uri', 'vscode://', { label: 'the vscode:// link' });
  } else if (platform === 'darwin') {
    add('cli', '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code', { label: 'the app’s code command' });
    add('cli', 'code', { label: 'the "code" command', onPath: true });
    add('uri', 'vscode://', { label: 'the vscode:// link' });
  } else {
    for (const file of ['/usr/bin/code', '/usr/local/bin/code', '/snap/bin/code']) add('cli', file, { label: file });
    add('cli', 'code', { label: 'the "code" command', onPath: true });
    add('uri', 'vscode://', { label: 'the vscode:// link' });
  }
  return list;
}

/** Kept for older callers: the first VS Code program found, or "code". */
export function findCode(env = process.env, platform = process.platform) {
  return vsCodeCandidates(env, platform).find((c) => c.kind === 'cli' && !c.onPath && fs.existsSync(c.file))?.file || 'code';
}

function attempt(candidate, folder, { timeoutMs = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!candidate.onPath && candidate.kind !== 'uri' && !fs.existsSync(candidate.file)) return reject(new Error('not installed there'));
    let command = candidate.file;
    let args = candidate.args ? candidate.args(folder) : [folder];
    if (candidate.kind === 'uri') {
      const link = uriFor(folder);
      [command, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', link]] : process.platform === 'darwin' ? ['open', [link]] : ['xdg-open', [link]];
    }
    const child = spawn(command, args, { stdio: 'ignore', windowsHide: true, detached: candidate.kind === 'exe' });
    // A program window keeps running: starting without an error is success. A command ends when it has passed the folder on.
    const timer = setTimeout(() => { if (candidate.kind === 'exe') { child.unref(); resolve(); } else reject(new Error('did not answer in time')); }, candidate.kind === 'exe' ? 2500 : timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); reject(new Error(err.code === 'ENOENT' ? 'not found' : err.message)); });
    child.on('exit', (code) => { clearTimeout(timer); if (code === 0 || (candidate.kind === 'exe' && code === null)) resolve(); else reject(new Error(`stopped with code ${code}`)); });
  });
}

export async function openInVsCode(folder, { candidates = vsCodeCandidates(), timeoutMs } = {}) {
  const failed = [];
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    try {
      await attempt(candidate, folder, { timeoutMs });
      return;
    } catch (err) {
      failed.push(`${candidate.label || candidate.file}: ${err.message}`);
    }
  }
  throw new Error(`VS Code could not be opened. Tried: ${failed.join('; ') || 'nothing'}. Install Visual Studio Code, or write its Code.exe path in the .env file as VSCODE_PATH=C:\\path\\to\\Code.exe and start the tool again. The folder is: ${folder}`);
}
