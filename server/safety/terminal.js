import fs from 'node:fs';
import path from 'node:path';
import spawn from 'cross-spawn';
import { redact, isSecretPath } from './protected.js';
import { PACKAGE_NAME } from './install.js';

/**
 * A terminal for the tool: each command is checked here, shown to you exactly as it will run, and runs only
 * after you approve THAT command. No shell is used, so ; & | > < ` $ cannot chain or redirect anything.
 */

const OPERATORS = /[;&|<>`$()\r\n{}^%]/;
const READ = new Set(['ls', 'dir', 'cat', 'type', 'pwd']);
const GIT_READ = new Set(['status', 'diff', 'log', 'show', 'branch', 'blame', 'ls-files', 'rev-parse']);
const NPM_BLOCK = new Set(['publish', 'unpublish', 'login', 'logout', 'adduser', 'token', 'config', 'set', 'link', 'deprecate', 'access', 'owner', 'team', 'exec', 'x', 'init', 'create', 'pack', 'cache', 'star', 'unstar', 'whoami', 'hook', 'profile']);
const NPM_OK = new Set(['run', 'run-script', 'test', 't', 'tst', 'install', 'i', 'add', 'ci', 'uninstall', 'remove', 'rm', 'un', 'ls', 'list', 'outdated', 'view', 'info', 'audit', 'dedupe', 'explain', 'why', 'prefix', 'root', 'version', '-v', '--version']);
const FLAGS_OK = new Set(['--save-dev', '-D', '--save', '-S', '--save-exact', '-E', '--no-save', '--legacy-peer-deps', '--dry-run', '--json', '--omit=dev', '--production', '--silent', '--no-audit', '--no-fund', '--prefer-offline', '--', '-w', '--workspace', '--version', '-v', '--help', '-h', '--depth=0', '--all', '--long', '-l', '-a', '-la', '-al']);

export function tokenize(text) {
  const out = [];
  let cur = '';
  let quote = '';
  let started = false;
  for (const ch of text.trim()) {
    if (quote) { if (ch === quote) quote = ''; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; started = true; continue; }
    if (/\s/.test(ch)) { if (started || cur) { out.push(cur); cur = ''; started = false; } continue; }
    cur += ch;
  }
  if (quote) throw new Error('A quote is not closed');
  if (started || cur) out.push(cur);
  return out;
}

const insideProject = (root, arg) => {
  if (/^(~|[a-zA-Z]:|\/|\\\\)/.test(arg) || arg.split(/[\\/]/).includes('..')) return false;
  const full = path.resolve(root, arg);
  return full === root || full.startsWith(root + path.sep);
};

/**
 * @returns {{ok: boolean, reason?: string, program?: string, args?: string[], shown?: string, risk?: string, notes?: string[]}}
 * `shown` is the command exactly as it will run, including any safety flag that was added.
 */
export function checkCommand(root, text) {
  const raw = String(text || '').trim();
  if (!raw) return { ok: false, reason: 'Type a command' };
  if (raw.length > 300) return { ok: false, reason: 'The command is too long (300 characters at most)' };
  if (OPERATORS.test(raw.replace(/"[^"]*"|'[^']*'/g, ''))) return { ok: false, reason: 'Chaining, pipes, redirects and variables are not allowed. Send one plain command at a time.' };
  let tokens;
  try { tokens = tokenize(raw); } catch (err) { return { ok: false, reason: err.message }; }
  const [program, ...rest] = tokens;
  const name = program.toLowerCase().replace(/\.(cmd|exe)$/, '');
  const notes = [];
  const refuse = (reason) => ({ ok: false, reason });
  const done = (risk, args, extra = []) => ({ ok: true, program, args, shown: [program, ...args].join(' '), risk, notes: [...notes, ...extra] });

  if (READ.has(name)) {
    const files = rest.filter((a) => !a.startsWith('-'));
    for (const f of files) {
      if (!insideProject(root, f)) return refuse(`“${f}” is outside the project folder`);
      if (isSecretPath(f.replace(/\\/g, '/'))) return refuse(`“${f}” holds secrets and cannot be shown`);
    }
    if (rest.some((a) => a.startsWith('-') && !FLAGS_OK.has(a))) return refuse('That option is not allowed');
    return done('reads only', rest);
  }
  if (name === 'git') {
    if (!GIT_READ.has(rest[0])) return refuse('Only reading git commands are allowed here (status, diff, log, show, branch, blame, ls-files). The tool never commits, pushes or changes git.');
    if (rest.some((a) => /^(-d|-D|-m|-M|--delete|--force|-f|--output|--ext-diff)/.test(a))) return refuse('That git option could change something');
    return done('reads only', ['--no-pager', ...rest]);
  }
  if (name === 'npm' || name === 'yarn' || name === 'pnpm') {
    const sub = rest[0];
    if (!sub) return refuse('Say what to run, for example: npm run build');
    if (NPM_BLOCK.has(sub)) return refuse(`“${name} ${sub}” is not allowed (it could publish, log in or change settings)`);
    if (name === 'npm' && !NPM_OK.has(sub)) return refuse(`“npm ${sub}” is not on the allowed list`);
    if (name !== 'npm' && !['run', 'test', 'install', 'add', 'remove', 'build', 'lint', 'ls', 'list', 'why', 'outdated'].includes(sub)) return refuse(`“${name} ${sub}” is not on the allowed list`);
    const installs = ['install', 'i', 'add', 'ci', 'uninstall', 'remove', 'rm', 'un'].includes(sub);
    const args = [sub];
    for (const a of rest.slice(1)) {
      if (a.startsWith('-')) {
        if (!FLAGS_OK.has(a)) return refuse(`The option “${a}” is not allowed`);
        args.push(a);
      } else if (['run', 'run-script'].includes(sub) && args.length === 1) {
        if (!/^[\w:.-]+$/.test(a)) return refuse('That script name is not valid');
        args.push(a);
      } else if (installs) {
        const bare = a.replace(/@[\w.^~<>=*-]+$/, '');
        if (!PACKAGE_NAME.test(bare)) return refuse(`“${a}” is not a package name. Links, folders and git addresses are not allowed.`);
        args.push(a);
      } else args.push(a);
    }
    if (installs && name === 'npm' && !args.includes('--ignore-scripts')) { args.push('--ignore-scripts'); notes.push('Added --ignore-scripts so no package can run its own install script'); }
    if (['run', 'run-script'].includes(sub) && name === 'npm' && !args.includes('--ignore-scripts')) { args.push('--ignore-scripts'); notes.push('Added --ignore-scripts so only the script you named runs'); }
    return done(installs ? 'changes dependencies (node_modules, and package.json for add/remove)' : ['run', 'run-script', 'test', 't', 'tst', 'build', 'lint'].includes(sub) ? 'runs a project script' : 'reads only', args);
  }
  if (name === 'npx') {
    if (rest.some((a) => /^(-y|--yes|-c|--call|--package|-p)/.test(a))) return refuse('npx may only run tools already installed in the project');
    const args = ['--no-install', ...rest.filter((a) => a !== '--no-install')];
    if (!args[1] || args[1].startsWith('-')) return refuse('Say which installed tool to run, for example: npx eslint src');
    if (!PACKAGE_NAME.test(args[1])) return refuse('That is not a tool name');
    notes.push('Added --no-install so nothing is downloaded');
    return done('runs an installed tool', args);
  }
  if (['tsc', 'eslint', 'prettier', 'vite', 'sass', 'php', 'composer'].includes(name)) {
    if (rest.some((a) => /^(--write|--fix|-w|--fix-dry-run=false)$/.test(a)) || (name === 'composer' && ['require', 'remove', 'update', 'install', 'create-project', 'config', 'global'].includes(rest[0]))) return refuse('That could rewrite files or change dependencies. Ask in the chat and the tool will make the change itself.');
    for (const a of rest.filter((x) => !x.startsWith('-'))) if (!insideProject(root, a)) return refuse(`“${a}” is outside the project folder`);
    return done('runs a tool', rest);
  }
  if (name === 'node') {
    if (!rest.length) return refuse('Say what to run, for example: node --version');
    if (rest.every((a) => ['-v', '--version'].includes(a))) return done('reads only', rest);
    if (rest.some((a) => /^(-e|--eval|-p|--print|-r|--require|--import|--loader|--experimental)/.test(a))) return refuse('Inline code and preloaded modules are not allowed. Run a file in the project.');
    const file = rest.find((a) => !a.startsWith('-'));
    if (!file || !insideProject(root, file) || !fs.existsSync(path.join(root, file))) return refuse('Run a file that exists inside the project folder');
    if (isSecretPath(file.replace(/\\/g, '/'))) return refuse('That file holds secrets');
    return done('runs a file from your project', rest);
  }
  return refuse(`“${program}” is not an allowed program. Allowed: npm, npx, yarn, pnpm, node, tsc, eslint, prettier, vite, sass, php, composer, and reading commands (git status/diff/log, ls, dir, cat, type).`);
}

/** Runs an already-checked command with no shell, no secrets in the environment and a time limit. */
export function runChecked(root, check, { timeoutMs = 5 * 60_000 } = {}) {
  const env = { ...process.env, CI: 'true' };
  delete env.ANTHROPIC_API_KEY;
  delete env.FIGMA_TOKEN;
  return new Promise((resolve) => {
    const child = spawn(check.program, check.args, { cwd: root, env, detached: process.platform !== 'win32', windowsHide: true });
    let output = '';
    const collect = (d) => { output = (output + d).slice(-12_000); };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    const timer = setTimeout(() => {
      collect('\n[stopped: time limit reached]');
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
      else process.kill(-child.pid, 'SIGKILL');
    }, timeoutMs);
    const finish = (code) => { clearTimeout(timer); resolve({ ok: code === 0, code, output: redact(output) }); };
    child.on('error', (err) => { collect(err.message); finish(1); });
    child.on('close', finish);
  });
}
