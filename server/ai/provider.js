import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import spawn from 'cross-spawn';
import { createClaudeAuth, claudeEnv } from './claudeAuth.js';

/** The one model and thinking level the tool uses. It never switches to another by itself. */
export const MODEL = 'claude-sonnet-5-5';
export const EFFORT = 'medium';
const MAX_AT_ONCE = 3;

const unavailable = (used) => new Error(`Claude Sonnet 5.5 was not used${used ? ` (the answer came from ${used})` : ''}. Check that your Claude plan includes Sonnet 5.5 and run "claude update". The tool does not switch to another model.`);

/** The JSON result of Claude Code names every model it used; Sonnet 5.5 must have written the answer. */
export function checkModel(modelUsage) {
  const used = Object.entries(modelUsage || {});
  if (!used.length) return;
  const main = used.sort((a, b) => (b[1]?.outputTokens || 0) - (a[1]?.outputTokens || 0))[0][0];
  if (!main.startsWith(MODEL)) throw unavailable(main);
}

/** Many tickets can run at once, but only a few Claude requests, so the computer stays responsive. */
export function limit(max) {
  let running = 0;
  const waiting = [];
  return async (work) => {
    if (running >= max) await new Promise((r) => waiting.push(r));
    else running += 1;
    try {
      return await work();
    } finally {
      if (waiting.length) waiting.shift()();
      else running -= 1;
    }
  };
}

const REQUIRED_FLAGS = ['--effort', '--model', '--safe-mode', '--restricted', '--tools', '--strict-mcp-config', '--no-session-persistence'];

function run(command, args, { input, cwd, env, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('The AI request timed out')); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e.code === 'ENOENT' ? new Error('Claude Code was not found. Install it and sign in, or set AI_PROVIDER=api in .env.') : e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else {
        let reason = err || out;
        try { reason = JSON.parse(out).result || reason; } catch { /* not JSON */ }
        reject(new Error(`Claude Code failed: ${String(reason).slice(0, 600)}`));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}

/**
 * Windows can report the temp folder by its short name (for example JOHNSM~1). Claude Code treats that
 * as a different folder from the long one and refuses to read the screenshots in it, so use the real name.
 */
export const makeWorkFolder = (base = os.tmpdir()) => fs.realpathSync.native(fs.mkdtempSync(path.join(base, 'taskfixer-ai-')));

/**
 * Runs Claude Code with no ability to edit or execute anything: only Read, confined to a temporary
 * folder holding copies of the images. Your hooks, plugins and MCP servers are not loaded.
 */
function cliProvider(config) {
  let checked = false;
  const configDir = path.join(config.dataDir, 'claude');
  fs.mkdirSync(configDir, { recursive: true });
  const auth = createClaudeAuth(config.claudeCommand, { configDir, interactive: !!config.hosted });
  return {
    name: 'Claude Code',
    status: auth.status,
    signIn: auth.signIn,
    submitCode: auth.submitCode,
    signOut: auth.signOut,
    async complete({ system, prompt, images = [] }) {
      const dir = makeWorkFolder();
      try {
        // The variable outranks the --effort option, so both are set to the same level.
        const env = { ...claudeEnv(configDir), CLAUDE_CODE_EFFORT_LEVEL: EFFORT };
        if (!checked) {
          const help = await run(config.claudeCommand, ['--help'], { cwd: dir, env, timeoutMs: 60_000 });
          const missing = REQUIRED_FLAGS.filter((f) => !help.includes(f));
          if (missing.length) throw new Error(`Update Claude Code (run "claude update"); it lacks ${missing.join(', ')}`);
          checked = true;
        }
        const names = images.map((img, i) => {
          const name = `image-${i + 1}${path.extname(img.file)}`;
          fs.copyFileSync(img.file, path.join(dir, name));
          return `${name}: ${img.label}`;
        });
        const imageNote = names.length ? `\n\nRead each of these image files before answering:\n${names.join('\n')}` : '';
        const out = await run(config.claudeCommand, [
          '-p', '--safe-mode', '--restricted', '--strict-mcp-config', '--no-session-persistence',
          '--tools', 'Read', '--output-format', 'json', '--model', MODEL, '--effort', EFFORT,
        ], { cwd: dir, env, input: `${system}\n\n${prompt}${imageNote}`, timeoutMs: 15 * 60_000 });
        const parsed = JSON.parse(out);
        if (parsed.is_error) throw new Error(`Claude Code: ${parsed.result}`);
        checkModel(parsed.modelUsage);
        return parsed.result;
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

function apiProvider(config) {
  const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
  return {
    name: 'Anthropic API',
    status: async () => ({ installed: true, signedIn: !!config.anthropicApiKey, method: process.env.HOST === '0.0.0.0' ? 'API key set on the server' : 'API key from .env' }),
    async signIn() { throw new Error(process.env.HOST === '0.0.0.0' ? 'The server has no ANTHROPIC_API_KEY set. Add it in the host\'s environment variables and redeploy.' : 'AI_PROVIDER=api uses the key in .env; there is nothing to sign in to'); },
    async signOut() {},
    async complete({ system, prompt, images = [] }) {
      if (!config.anthropicApiKey) throw new Error('ANTHROPIC_API_KEY is not set in .env');
      const content = images.flatMap((img) => [
        { type: 'text', text: img.label },
        { type: 'image', source: { type: 'base64', media_type: types[path.extname(img.file).toLowerCase()], data: fs.readFileSync(img.file).toString('base64') } },
      ]);
      content.push({ type: 'text', text: prompt });
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': config.anthropicApiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: MODEL, max_tokens: 32000, output_config: { effort: EFFORT }, system, messages: [{ role: 'user', content }] }),
        signal: AbortSignal.timeout(15 * 60_000),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${data.error?.message || 'request failed'}`);
      if (data.model && !data.model.startsWith(MODEL)) throw unavailable(data.model);
      if (data.stop_reason === 'max_tokens') throw new Error('The AI answer was cut off. Split the task into smaller tasks.');
      return data.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
    },
  };
}

export const createProvider = (config) => {
  const provider = config.aiProvider === 'api' ? apiProvider(config) : cliProvider(config);
  const slot = limit(MAX_AT_ONCE);
  return { ...provider, complete: (request) => slot(() => provider.complete(request)) };
};

/**
 * One AI provider per signed-in person on a server. Each person's Claude login is kept in their own folder.
 * They choose between signing in with their own Claude account and, when the server has a key, using that key.
 */
export function createUserProvider(config, dataDir, readMode) {
  const own = { ...config, dataDir };
  const login = createProvider({ ...own, aiProvider: 'cli' });
  const server = config.anthropicApiKey ? createProvider({ ...own, aiProvider: 'api' }) : null;
  const pick = () => (readMode() === 'server' && server ? server : login);
  return {
    get name() { return pick().name; },
    status: () => pick().status(),
    signIn: (...args) => pick().signIn(...args),
    submitCode: (code) => login.submitCode(code),
    signOut: () => pick().signOut(),
    complete: (request) => pick().complete(request),
  };
}

/**
 * Chooses the AI engine for every request. Google Gemini is the default; Claude is an optional extra.
 * If the first engine is missing or fails (quota, outage, signed out), the next one answers, so work never stops
 * just because one engine is unavailable. `claude` is the Claude provider (it keeps the Claude sign-in methods).
 */
export function createAiRouter({ claude, gemini, claudeUsable, preferred = () => 'gemini', statusTtlMs = 0 }) {
  const state = { last: '', fellBack: false, lastError: '' };
  // Asking Claude Code whether it is signed in starts a program, which is slow on a small server and was done on every
  // page refresh. The answer is kept briefly (and dropped at once when signing in or out), and parallel asks share one.
  const cache = { at: 0, value: null, pending: null };
  const forget = () => { cache.at = 0; cache.value = null; };
  const status = (...a) => {
    if (!statusTtlMs) return claude.status?.(...a);
    if (cache.value && Date.now() - cache.at < statusTtlMs) return Promise.resolve(cache.value);
    cache.pending ??= Promise.resolve(claude.status?.(...a)).then((v) => { cache.value = v; cache.at = Date.now(); return v; }).finally(() => { cache.pending = null; });
    return cache.pending;
  };
  const engines = async () => {
    const list = [];
    if (gemini?.configured()) list.push({ id: 'gemini', provider: gemini });
    if (await claudeUsable(status).catch(() => false)) list.push({ id: 'claude', provider: claude });
    if (preferred() === 'claude') list.reverse();
    return list;
  };
  return {
    get name() { return claude.name; },
    status,
    signIn: async (...a) => { forget(); try { return await claude.signIn(...a); } finally { forget(); } },
    submitCode: async (...a) => { forget(); try { return await claude.submitCode?.(...a); } finally { forget(); } },
    signOut: async (...a) => { forget(); try { return await claude.signOut?.(...a); } finally { forget(); } },
    gemini,
    /** What would answer a request right now. */
    async info() {
      const list = await engines();
      return {
        ready: list.length > 0, active: list[0]?.provider.name || '', backup: list[1]?.provider.name || '',
        gemini: { configured: !!gemini?.configured(), model: gemini?.models?.[0] || '' }, preferred: preferred(),
        last: state.last, fellBack: state.fellBack, lastError: state.lastError,
      };
    },
    async complete(request) {
      const list = await engines();
      if (!list.length) throw new Error('No AI engine is ready. Add GEMINI_API_KEY (a free Google Gemini key) in the server\'s environment variables; Claude is optional.');
      let first;
      for (const [i, { provider }] of list.entries()) {
        try {
          const answer = await provider.complete(request);
          Object.assign(state, { last: provider.name, fellBack: i > 0, lastError: first ? first.message.slice(0, 300) : '' });
          return answer;
        } catch (err) {
          first = first || err;
          if (i === list.length - 1) throw list.length > 1 ? new Error(`${first.message} (the backup engine also failed: ${err.message})`) : err;
        }
      }
      throw first;
    },
  };
}
