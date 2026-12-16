/*
 * An ordinary Chrome or Edge window for signing in. It is started like any program, with nothing
 * controlling it: Google refuses sign-in in automated or "controlled" browsers. It has a profile of
 * its own, so your everyday browser is not touched.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export function findBrowser(env = process.env, platform = process.platform) {
  const win = (...parts) => [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).map((root) => path.join(root, ...parts));
  const candidates = {
    win32: [['chrome', win('Google', 'Chrome', 'Application', 'chrome.exe')], ['msedge', win('Microsoft', 'Edge', 'Application', 'msedge.exe')]],
    darwin: [['chrome', ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']], ['msedge', ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']]],
    linux: [['chrome', ['/opt/google/chrome/chrome']], ['msedge', ['/opt/microsoft/msedge/msedge']]],
  }[platform] || [];
  for (const [channel, files] of candidates) {
    const executablePath = files.find((file) => fs.existsSync(file));
    if (executablePath) return { channel, executablePath };
  }
  return null;
}

// Keeps you signed in after the window is closed (sites often use cookies that would otherwise be dropped).
export const KEEP_SESSION = '--restore-last-session';

/** Asks our own sign-in window (only the program this tool started) to close; forces it if it ignores that. */
function closeWindow(child) {
  if (process.platform === 'win32') {
    const kill = (...extra) => spawn('taskkill', ['/PID', String(child.pid), '/T', ...extra], { stdio: 'ignore' }).on('error', () => child.kill());
    kill();
    setTimeout(() => { if (child.exitCode === null) kill('/F'); }, 5000).unref();
  } else child.kill('SIGTERM');
}

/** Opens the window and resolves when you have closed it, or when `signal` asks for it to be closed. */
export function openNormalWindow({ executablePath, dir, url, signal }) {
  const args = [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--disable-features=msEdgeStartupBoost', KEEP_SESSION, '--new-window', url];
  return new Promise((resolve, reject) => {
    const child = spawn(executablePath, args, { stdio: 'ignore' });
    const close = () => closeWindow(child);
    signal?.addEventListener('abort', close, { once: true });
    child.on('error', () => reject(new Error('The browser window could not be opened')));
    child.on('exit', () => { signal?.removeEventListener('abort', close); resolve(); });
  });
}
