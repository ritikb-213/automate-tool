import fs from 'node:fs';
import path from 'node:path';
import spawn from 'cross-spawn';
import { redact } from './protected.js';

const ALLOWED = ['lint', 'test', 'build', 'typecheck', 'type-check'];
const DANGEROUS = /(\brm\b|\brmdir\b|\brimraf\b|\bdel\b|remove-item|\bformat\s|\bgit\b|deploy|publish|release|\bvercel\b|\bnetlify\b|\bfirebase\b|\bgh-pages\b|\bscp\b|\brsync\b|\bftp\b|\bssh\b|\bcurl\b|\bwget\b|powershell|\bnpm\s+(i|ci|install|uninstall|update)\b|\b(yarn|pnpm)\s+(add|remove|install|up)\b|--fix\b|--write\b|\bshutdown\b)/i;

export function listScripts(root) {
  const file = path.join(root, 'package.json');
  if (!fs.existsSync(file)) return [];
  let scripts = {};
  try {
    scripts = JSON.parse(fs.readFileSync(file, 'utf8')).scripts || {};
  } catch {
    return [];
  }
  return ALLOWED.filter((n) => scripts[n]).map((name) => {
    const command = scripts[name];
    const blocked = DANGEROUS.test(command)
      ? 'contains a command that could delete, publish, install or rewrite files'
      : /\b(npm|yarn|pnpm)\s+run\b|\b(npm-run-all|run-s|run-p)\b/i.test(command)
        ? 'calls other scripts, which cannot be checked — run it yourself'
        : null;
    return { name, command, blocked };
  });
}

export function runScript(root, name, { timeoutMs = 5 * 60_000 } = {}) {
  const script = listScripts(root).find((s) => s.name === name);
  if (!script) throw new Error('Script not available');
  if (script.blocked) throw new Error(`Refused: "${name}" ${script.blocked}`);
  const env = { ...process.env, CI: 'true' };
  delete env.ANTHROPIC_API_KEY;
  delete env.FIGMA_TOKEN;
  return new Promise((resolve) => {
    // --ignore-scripts skips pre/post hooks, which were not reviewed.
    const child = spawn('npm', ['run', name, '--ignore-scripts'], { cwd: root, env, detached: process.platform !== 'win32' });
    let output = '';
    const collect = (d) => { output = (output + d).slice(-20_000); };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    const timer = setTimeout(() => {
      collect('\n[stopped: time limit reached]');
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
      else process.kill(-child.pid, 'SIGKILL');
    }, timeoutMs);
    const done = (code) => {
      clearTimeout(timer);
      resolve({ name, command: script.command, ok: code === 0, code, output: redact(output), at: new Date().toISOString() });
    };
    child.on('error', (err) => { collect(err.message); done(1); });
    child.on('close', done);
  });
}
