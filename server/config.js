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

/** True on a hosted server (the Docker image sets HOST=0.0.0.0): settings come from the host's environment variables. */
export const isHosted = (env = process.env) => env.HOST === '0.0.0.0';

const HOSTED_KEYS = ['ASANA_CLIENT_ID', 'ASANA_CLIENT_SECRET', 'DATABASE_URL', 'DATA_ENCRYPTION_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'RESEND_API_KEY', 'MAIL_FROM', 'PUBLIC_URL', 'RENDER_EXTERNAL_URL', 'TRUST_PROXY_HOPS', 'AI_PROVIDER', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'FIGMA_TOKEN', 'PORT', 'TASKFIXER_DATA_DIR', 'TASKFIXER_BACKUP_DIR', 'TASKFIXER_PROJECTS_DIR', 'SESSION_SECRET', 'SIGNUP_CODE', 'ALLOWED_ORIGINS', 'OWNER_RESET_CODE', 'RESET_LINK_EMAIL'];
// Secrets are taken out of process.env once read, so commands run for a project (npm, git, node) never inherit them.
const SECRET_KEYS = ['ASANA_CLIENT_SECRET', 'DATABASE_URL', 'DATA_ENCRYPTION_KEY', 'GOOGLE_CLIENT_SECRET', 'RESEND_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'FIGMA_TOKEN', 'SESSION_SECRET', 'SIGNUP_CODE', 'OWNER_RESET_CODE'];

export function loadConfig(overrides = {}) {
  const hosted = isHosted();
  const fromHost = {};
  if (hosted) {
    for (const k of HOSTED_KEYS) {
      // Hosts sometimes keep stray spaces or quotes around a pasted value.
      const value = String(process.env[k] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
      if (value) fromHost[k] = value;
    }
    for (const k of SECRET_KEYS) delete process.env[k];
  }
  const env = { ...fromHost, ...readEnvFile(path.join(APP_ROOT, '.env')), ...overrides };
  const dataDir = path.resolve(env.TASKFIXER_DATA_DIR || defaultDataDir());
  return {
    // A separate data folder (as the tests use) keeps its backups with it.
    backupDir: path.resolve(env.TASKFIXER_BACKUP_DIR || (env.TASKFIXER_DATA_DIR || hosted ? path.join(dataDir, 'backups') : path.join(desktopDir(), 'TaskFixer Backups'))),
    port: Number(env.PORT) || 4317,
    vscodePath: env.VSCODE_PATH || '',
    dataDir,
    // A server has no Claude Code sign-in to use, so it defaults to the Anthropic API.
    aiProvider: (env.AI_PROVIDER || (hosted ? 'api' : 'cli')) === 'api' ? 'api' : 'cli',
    hosted,
    resetLinkEmail: env.RESET_LINK_EMAIL || '',
    projectsDir: path.resolve(env.TASKFIXER_PROJECTS_DIR || path.join(dataDir, '..', 'projects')),
    sessionSecret: env.SESSION_SECRET || '',
    databaseUrl: env.DATABASE_URL || '',
    dataEncryptionKey: env.DATA_ENCRYPTION_KEY || '',
    publicUrl: String(env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '').trim().replace(/\/$/, ''),
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || '',
    resendApiKey: env.RESEND_API_KEY || '',
    asanaClientId: env.ASANA_CLIENT_ID || '',
    asanaClientSecret: env.ASANA_CLIENT_SECRET || '',
    mailFrom: env.MAIL_FROM || '',
    trustProxyHops: Math.max(1, Number(env.TRUST_PROXY_HOPS) || 1),
    signupCode: env.SIGNUP_CODE || '',
    allowedOrigins: String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
    // The model is fixed to Sonnet 5.5; a different AI_MODEL in .env is reported on the Settings page, not used.
    aiModel: env.AI_MODEL || 'claude-sonnet-5-5',
    anthropicApiKey: env.ANTHROPIC_API_KEY || '',
    // Google Gemini (free tier) is the default AI engine; Claude is optional.
    geminiApiKey: env.GEMINI_API_KEY || env.GOOGLE_API_KEY || '',
    geminiModel: env.GEMINI_MODEL || '',
    claudeCommand: env.CLAUDE_COMMAND || 'claude',
    figmaToken: env.FIGMA_TOKEN || '',
  };
}
