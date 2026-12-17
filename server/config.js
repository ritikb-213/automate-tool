import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Reads .env into an object. Values are never put into process.env, so child processes do not inherit them. */
function readEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

// Settings and sign-ins stay outside Desktop/OneDrive on purpose, so they are never synced to the cloud.
function defaultDataDir() {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'TaskFixer');
  }
  return path.join(os.homedir(), '.taskfixer');
}

/** Your Desktop. Windows often moves it into OneDrive, so that one is tried first. */
export function desktopDir(env = process.env, home = os.homedir()) {
  const found = [env.OneDrive && path.join(env.OneDrive, 'Desktop'), path.join(home, 'Desktop')].find((d) => d && fs.existsSync(d));
  return found || path.join(home, 'Desktop');
}

export function loadConfig(overrides = {}) {
  const env = { ...readEnvFile(path.join(APP_ROOT, '.env')), ...overrides };
  const dataDir = path.resolve(env.TASKFIXER_DATA_DIR || defaultDataDir());
  const webOrigin = String(env.TASKFIXER_WEB_ORIGIN || '').trim().replace(/\/$/, '');
  if (webOrigin) {
    let parsed;
    try { parsed = new URL(webOrigin); } catch { throw new Error('TASKFIXER_WEB_ORIGIN must be an HTTPS origin, for example https://taskfixer.vercel.app'); }
    if (parsed.protocol !== 'https:' || parsed.origin !== webOrigin) throw new Error('TASKFIXER_WEB_ORIGIN must be an HTTPS origin without a path');
  }
  return {
    // A separate data folder (as the tests use) keeps its backups with it.
    backupDir: path.resolve(env.TASKFIXER_BACKUP_DIR || (env.TASKFIXER_DATA_DIR ? path.join(dataDir, 'backups') : path.join(desktopDir(), 'TaskFixer Backups'))),
    port: Number(env.PORT) || 4317,
    vscodePath: env.VSCODE_PATH || '',
    dataDir,
    aiProvider: env.AI_PROVIDER === 'api' ? 'api' : 'cli',
    // The model is fixed to Sonnet 5.5; a different AI_MODEL in .env is reported on the Settings page, not used.
    aiModel: env.AI_MODEL || 'claude-sonnet-5-5',
    anthropicApiKey: env.ANTHROPIC_API_KEY || '',
    claudeCommand: env.CLAUDE_COMMAND || 'claude',
    figmaToken: env.FIGMA_TOKEN || '',
    webOrigin,
  };
}
