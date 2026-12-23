// Signs in to a platform in a normal browser window on YOUR computer (Google sign-in works there), then adds that one
// site's sign-in to your online TaskFixer. Your Google sign-in is never sent, and the temporary browser is deleted.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { findBrowser, KEEP_SESSION, openNormalWindow } from '../server/browser/normalWindow.js';
import { siteState } from '../server/browser/siteState.js';

/** TaskFixer copies the code when you press its button, so there is nothing to type. */
export function copiedCode(read = () => execFileSync(...(process.platform === 'win32' ? ['powershell.exe', ['-NoProfile', '-Command', 'Get-Clipboard']] : ['pbpaste', []]), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) {
  try {
    const text = String(read()).trim();
    return /^[A-Za-z0-9_-]{24}$/.test(text) ? text : '';
  } catch { return ''; }
}

export async function connect({ server, code, ask, say = console.log, browser = findBrowser(), openWindow = openNormalWindow }) {
  const base = new URL(server);
  if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) throw new Error('The TaskFixer address must start with https://');
  const post = async (route, body) => {
    const res = await fetch(new URL(route, base), { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `The server answered ${res.status}. It may be waking up: try again.`);
    return data;
  };
  if (!browser) throw new Error('Install Google Chrome or Microsoft Edge, then try again.');
  const info = await post('/api/connect/info', { code });
  say(`\nThis adds your ${info.name} sign-in to the TaskFixer account ${info.account} on ${base.host}.`);
  if (/^n/i.test(await ask('Press Enter if that is your account (or type n to stop): '))) throw new Error('Stopped. Nothing was sent.');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskfixer-connect-'));
  try {
    say(`\nA new browser window is opening. Sign in to ${info.name}, wait for your task list, then CLOSE that window.`);
    await openWindow({ executablePath: browser.executablePath, dir, url: info.url });
    say('Reading the sign-in...');
    const context = await chromium.launchPersistentContext(dir, {
      headless: true, ...(browser.channel ? { channel: browser.channel } : { executablePath: browser.executablePath }),
      args: [KEEP_SESSION], ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic'],
    });
    let state;
    let at = '';
    try {
      // The window's tabs come back, which tells us which page you ended on.
      await new Promise((r) => setTimeout(r, 4000));
      const host = new URL(info.url).hostname.replace(/^(www|app)\./, '');
      const pages = context.pages().map((p) => p.url()).filter((u) => { try { const x = new URL(u); return (x.hostname === host || x.hostname.endsWith(`.${host}`)) && x.pathname !== '/'; } catch { return false; } });
      at = pages.at(-1) || '';
      // Visit the site once, so sign-ins kept in the page's own storage are read too.
      const visit = await context.newPage();
      await visit.goto(at || info.url, { waitUntil: 'load', timeout: 30_000 }).catch(() => {});
      state = siteState(await context.storageState(), info.url);
    } finally { await context.close(); }
    if (!state.cookies.length && !state.origins.length) throw new Error(`No ${info.name} sign-in was found. Sign in fully before closing the window.`);
    if (!at) at = (await ask('Paste the address of your task list page (or press Enter to skip): ')).trim();
    say('Sending it to TaskFixer...');
    return await post('/api/connect/upload', { code, state, at });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const server = process.env.TASKFIXER_URL || 'https://automate-tool.onrender.com';
    const code = copiedCode() || (await rl.question('In TaskFixer press "Sign in with Google", then paste the code here: ')).trim();
    const result = await connect({ server, code, ask: (q) => rl.question(q) });
    console.log(result.connected ? '\nDone. TaskFixer is connected.' : `\nNot connected: ${result.message}`);
  } catch (err) {
    console.error(`\n${err.message}`);
    process.exitCode = 1;
  } finally { rl.close(); }
}
