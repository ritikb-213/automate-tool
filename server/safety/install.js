import fs from 'node:fs';
import path from 'node:path';
import spawn from 'cross-spawn';
import { redact } from './protected.js';

/** Real npm package names only: nothing that looks like a path, a URL or a command. */
export const PACKAGE_NAME = /^(@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/;

const MANAGERS = [['yarn.lock', 'yarn add'], ['pnpm-lock.yaml', 'pnpm add'], ['bun.lockb', 'bun add'], ['bun.lock', 'bun add']];

const readPackage = (root) => {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return {}; }
};

/**
 * Every package package.json lists right now, in all groups. The list saved when the project was added goes stale
 * as soon as a package is installed, which made the tool keep reporting "not in package.json" after it had
 * installed the package itself, so the live file is always read and the old list is only a fallback.
 */
export function liveDependencies(root, saved = []) {
  const pkg = readPackage(root);
  const live = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].flatMap((g) => Object.keys(pkg[g] || {}));
  return [...new Set([...saved, ...live])];
}

/** The version range package.json asks for, or null when it is not listed. */
export function declaredRange(root, name) {
  const pkg = readPackage(root);
  for (const group of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    if (pkg[group]?.[name]) return pkg[group][name];
  }
  return null;
}

/** Is the package in the project's node_modules (or one a few folders above it, as in a monorepo)? */
export function isInstalled(root, name) {
  let dir = path.resolve(root);
  for (let i = 0; i < 4; i += 1) {
    if (fs.existsSync(path.join(dir, 'node_modules', ...name.split('/'), 'package.json'))) return true;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return false;
}

/**
 * The exact command for one install, built only from a package name that passed the check above.
 * "listed" packages are put in node_modules only (nothing in package.json or the lock file changes).
 * "add" packages are added to package.json, which is why that choice is shown to you first.
 */
export function installPlan(root, name, mode) {
  if (!PACKAGE_NAME.test(name) || name.length > 214) throw new Error('That is not a valid package name');
  const manager = MANAGERS.find(([file]) => fs.existsSync(path.join(root, file)));
  const listed = mode === 'listed';
  const args = listed
    ? ['install', '--no-save', '--ignore-scripts', '--no-audit', '--no-fund']
    : ['install', '--ignore-scripts', '--no-audit', '--no-fund', name];
  return { name, mode, args, command: `npm ${args.join(' ')}`, manual: manager ? `${manager[1]} ${name}` : null, saves: !listed };
}

/** Does this package exist on npm? A name that is not found is never installed. Network trouble does not block. */
export function existsOnRegistry(name) {
  if (!PACKAGE_NAME.test(name)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const child = spawn('npm', ['view', name, 'name', '--json'], { env: { ...process.env, ANTHROPIC_API_KEY: '', FIGMA_TOKEN: '' } });
    let out = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { child.kill(); resolve(true); }, 30_000);
    child.on('error', () => { clearTimeout(timer); resolve(true); });
    child.on('close', (code) => { clearTimeout(timer); resolve(code === 0 || !/E404|404 Not Found|is not in this registry/i.test(out)); });
  });
}

/** Runs it with no shell, no secrets in the environment and a time limit. */
export function runInstall(root, plan, { timeoutMs = 5 * 60_000 } = {}) {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.FIGMA_TOKEN;
  return new Promise((resolve) => {
    const child = spawn('npm', plan.args, { cwd: root, env, detached: process.platform !== 'win32' });
    let output = '';
    const collect = (d) => { output = (output + d).slice(-6000); };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    const timer = setTimeout(() => {
      collect('\n[stopped: time limit reached]');
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
      else process.kill(-child.pid, 'SIGKILL');
    }, timeoutMs);
    const done = (code) => { clearTimeout(timer); resolve({ ok: code === 0, code, output: redact(output) }); };
    child.on('error', (err) => { collect(err.message); done(1); });
    child.on('close', done);
  });
}
