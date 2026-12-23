import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import spawn from 'cross-spawn';
import { spawn as nodeSpawn } from 'node:child_process';

/*
 * Sign-in is done entirely by the official Claude Code program. This module never receives, reads or
 * stores a password, code or token: it starts "claude auth login" and asks "claude auth status"
 * whether it worked. The account name and plan are
 * only shown to you on screen and are not saved.
 */
export function claudeEnv(configDir) {
  const env = { ...process.env, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' };
  delete env.FIGMA_TOKEN;
  if (configDir) {
    // TaskFixer keeps its own Claude sign-in, so nothing from this computer's other sign-ins is used.
    env.CLAUDE_CONFIG_DIR = configDir;
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
  }
  return env;
}

export function readStatus(command, env) {
  return new Promise((resolve) => {
    const child = spawn(command, ['auth', 'status', '--json'], { cwd: os.tmpdir(), env, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => child.kill(), 30_000);
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => { clearTimeout(timer); resolve({ installed: false, signedIn: false, method: null }); });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const data = JSON.parse(out);
        const on = data.loggedIn === true;
        resolve({ installed: true, signedIn: on, method: on ? String(data.authMethod) : null, email: on && data.email ? String(data.email) : null, plan: on && data.subscriptionType ? String(data.subscriptionType) : null });
      } catch {
        resolve({ installed: false, signedIn: false, method: null });
      }
    });
  });
}

/** Starts the official sign-in, which opens Claude's login page in your default browser. */
export function openSignInWindow(command, { env, email = '' } = {}) {
  if (/[&|<>^"%!\r\n]/.test(command)) throw new Error('CLAUDE_COMMAND contains characters that are not allowed');
  const options = { cwd: os.tmpdir(), env, detached: true, stdio: 'ignore' };
  // Only a plain address may reach the command line.
  const hint = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(email) ? ['--email', email] : [];
  // On Windows a visible window lets you paste a code to Claude Code itself if the browser asks for it.
  const child = process.platform === 'win32'
    ? nodeSpawn('cmd.exe', ['/d', '/s', '/c', `"start "Claude Code sign-in" cmd /c ""${command}" auth login ${hint.join(' ')} & pause""`], { ...options, windowsVerbatimArguments: true })
    : nodeSpawn(command, ['auth', 'login', ...hint], options);
  child.on('error', () => {});
  child.unref();
}

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const LOGIN_URL = /https:\/\/[^\s"'<>)\]]+/;

/**
 * On a server there is no browser to open. Claude Code's own login is started with its input and output
 * connected to us: we pass its sign-in address to the person and give it the code they paste back.
 * The code goes straight to Claude Code and is never stored or logged.
 */
function createInteractiveLogin(command, env) {
  let session = null;
  const stop = () => { if (session) { clearTimeout(session.timer); session.child.kill(); session = null; } };

  function start(email = '') {
    if (/[&|<>^"%!\r\n]/.test(command)) throw new Error('CLAUDE_COMMAND contains characters that are not allowed');
    stop();
    const hint = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(email) ? ['--email', email] : [];
    const child = spawn(command, ['auth', 'login', ...hint], { cwd: os.tmpdir(), env: { ...env, BROWSER: 'true', NO_COLOR: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    const mine = { child, text: '', closed: false, timer: setTimeout(() => child.kill(), 10 * 60_000) };
    session = mine;
    const take = (d) => { mine.text = (mine.text + d).slice(-8000); };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.stdin.on('error', () => {});
    child.on('error', () => { mine.closed = true; mine.missing = true; });
    child.on('close', () => { mine.closed = true; clearTimeout(mine.timer); });
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + 30_000;
      const look = () => {
        const url = mine.text.replace(ANSI, '').match(LOGIN_URL)?.[0];
        if (url) return resolve({ url });
        if (mine.missing) return reject(new Error('Claude Code is not installed on this server.'));
        if (mine.closed || Date.now() > deadline) { stop(); return reject(new Error('Claude Code did not give a sign-in address. Try again.')); }
        return setTimeout(look, 150);
      };
      look();
    });
  }

  /** Hands the pasted code to Claude Code and waits for it to finish. */
  async function submit(code) {
    const clean = String(code || '').trim();
    if (!/^[\w#.~+/=-]{6,400}$/.test(clean)) throw new Error('That does not look like the code from Claude’s page. Copy it again.');
    if (!session || session.closed) throw new Error('The sign-in expired. Press Sign in with Claude again.');
    const mine = session;
    mine.child.stdin.write(`${clean}\n`);
    const deadline = Date.now() + 60_000;
    while (!mine.closed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    if (session === mine) stop();
  }
  return { start, submit, stop };
}

export function createClaudeAuth(command, { configDir, launch = openSignInWindow, pollMs = 3000, timeoutMs = 5 * 60_000, interactive = false } = {}) {
  let waiting = null;
  const env = claudeEnv(configDir);
  // On a server, someone who never connected Claude has no saved sign-in. Saying so directly avoids starting the Claude
  // program for every person on every screen refresh, which stalls a small server.
  const never = () => interactive && !!configDir && !fs.existsSync(path.join(configDir, '.credentials.json'));
  const status = async () => (never() ? { installed: true, signedIn: false, method: null } : readStatus(command, env));
  const missing = () => new Error('Claude Code was not found. Install it, then try again.');

  const remote = interactive ? createInteractiveLogin(command, env) : null;

  async function signIn(email) {
    const now = await status();
    if (!now.installed) throw missing();
    if (now.signedIn) return {};
    if (remote) return remote.start(email);
    launch(command, { env, email });
    return {};
  }

  /** Server only: the code the person pasted from Claude's sign-in page. */
  async function submitCode(code) {
    if (!remote) throw new Error('This sign-in does not use a pasted code');
    await remote.submit(code);
    return status();
  }

  /** Ends TaskFixer's Claude sign-in, using Claude Code's own command. */
  function signOut() {
    return new Promise((resolve, reject) => {
      const child = spawn(command, ['auth', 'logout'], { cwd: os.tmpdir(), env, stdio: 'ignore' });
      child.on('error', () => reject(missing()));
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('Claude Code could not sign out'))));
    });
  }

  /** Called only when a task you started needs Claude. Opens the sign-in once and waits for you. */
  async function ensureSignedIn(onWaiting = () => {}) {
    const now = await status();
    if (!now.installed) throw missing();
    if (now.signedIn) return;
    waiting ??= (async () => {
      launch(command, { env });
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, pollMs));
        if ((await status()).signedIn) return;
      }
      throw new Error('Sign-in was not completed. Sign in to Claude Code, then analyze the task again.');
    })().finally(() => { waiting = null; });
    onWaiting();
    await waiting;
  }

  return { status, signIn, submitCode, signOut, ensureSignedIn };
}
