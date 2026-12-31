import { checkStorage } from './storage.js';
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import express from 'express';
import spawn from 'cross-spawn';
import { APP_ROOT } from './config.js';
import { createStore, newId } from './store.js';
import { createSettings } from './settings.js';
import { createUserAuth, passwordProblems } from './auth/users.js';
import { createMailer } from './auth/mailer.js';
import { createBrowser, typedUrl } from './browser/capture.js';
import { findBrowser } from './browser/normalWindow.js';
import { openInVsCode, vsCodeCandidates } from './editor.js';
import { createProvider, createUserProvider, createAiRouter, limit, MODEL, EFFORT } from './ai/provider.js';
import { geminiProvider } from './ai/gemini.js';
import { createAsanaApi, ASANA_HOME } from './platforms/asanaApi.js';
import { dayKey, readOpusToday, safeZone, shownDay } from './platforms/today.js';
import { SYSTEM, CHAT, TICKET, TICKET_CHAT, wrap, parseJson } from './ai/prompts.js';
import { parseFigmaUrl } from './figma/figma.js';
import { createPipeline, touchedPaths } from './workflow/pipeline.js';
import { extractTasks } from './platforms/extract.js';
import { PLATFORMS, platformName } from './platforms/platforms.js';
import { saveForSharing, checkSharedLink, reportMarkdown, projectReport } from './reports.js';
import { resolveInside, assertProjectRoot, normalizeRel, isInside } from './safety/pathGuard.js';
import { redact, isSecretPath } from './safety/protected.js';
import { listScripts } from './safety/commands.js';
import { analyzeProject } from './project/analyzer.js';

/** A page that offers "Log in" and has no way to log out: a public home page, the same whether or not you are signed in. */
export function isPublicPage(page) {
  if (page.needsSignIn || !/^https?:/.test(page.url || '')) return false;
  const links = page.links || [];
  const here = new URL(page.url).host;
  const offersLogin = links.some((l) => { try { const u = new URL(l.href); return u.host === here && /^\/(log-?in|sign-?in)\/?$/i.test(u.pathname); } catch { return false; } });
  return offersLogin && !/\b(log ?out|sign ?out)\b/i.test(`${page.text || ''} ${links.map((l) => l.text).join(' ')}`);
}

/**
 * When only a site's home address was given, the page the person was on after signing in is the better one to
 * check and read. Returns that address, or '' to keep what they typed.
 */
export function signedInAddress(typed, current) {
  try {
    const from = new URL(typed);
    const to = new URL(current);
    if (from.pathname !== '/' || from.search || from.hash) return '';
    const home = from.hostname.replace(/^www\./, '');
    if (to.protocol !== from.protocol || (to.hostname !== home && !to.hostname.endsWith(`.${home}`))) return '';
    if (to.pathname === '/' && !to.hash) return '';
    if (/\/(log-?in|sign-?in|sign-?up|register|sso|auth|oauth|callback|forgot-password|legal|contact)(\/|\.|$)/i.test(to.pathname)) return '';
    if ([...to.searchParams.keys()].some((k) => /token|code|key|session|secret/i.test(k)) || /token=/i.test(to.hash)) return '';
    return to.href;
  } catch { return ''; }
}
const publicPageMessage = (name) => `This is ${name}'s public home page, so it cannot show whether you are signed in. Press "Log in to ${name}", sign in, open your task list on that screen, then press "I've signed in".`;

/** Opens the operating system's own folder window and returns the chosen folder ('' if cancelled). */
function pickFolder() {
  const commands = {
    win32: ['powershell.exe', ['-NoProfile', '-STA', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Choose your project folder'; $o = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; if ($d.ShowDialog($o) -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; $d.SelectedPath }"]],
    darwin: ['osascript', ['-e', 'try', '-e', 'POSIX path of (choose folder with prompt "Choose your project folder")', '-e', 'end try']],
    linux: ['zenity', ['--file-selection', '--directory', '--title=Choose your project folder']],
  };
  const [command, args] = commands[process.platform] || commands.linux;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args);
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => reject(new Error('The folder window could not be opened on this computer')));
    child.on('close', () => resolve(out.trim()));
  });
}

export function createApp(config, overrides = {}) {
  // Tests point the connectable sites at a stand-in.
  const connectable = PLATFORMS.map((p) => (overrides.connectSites?.[p.key] ? { ...p, connect: overrides.connectSites[p.key] } : p));
  fs.mkdirSync(config.dataDir, { recursive: true });
  const allowRemote = process.env.HOST === '0.0.0.0';
  const hosted = allowRemote;
  const storage = checkStorage(config.dataDir, { hosted: allowRemote, external: !!overrides.externalStorage });
  const userAuth = createUserAuth(config.dataDir, {
    secret: config.sessionSecret, signupCode: config.signupCode, publicUrl: config.publicUrl,
    mailer: overrides.mailer || createMailer({ apiKey: config.resendApiKey, from: config.mailFrom }),
    google: { clientId: config.googleClientId, clientSecret: config.googleClientSecret },
    fetchImpl: overrides.fetchImpl || fetch,
  });
  const reqStorage = new AsyncLocalStorage();
  const userContexts = new Map();
  const signInBrowser = overrides.signInBrowser || findBrowser();
  // Locally there is one Claude sign-in. On a server each person has their own, so the provider follows the request.
  const geminiEngine = overrides.gemini || geminiProvider(config);
  const localProvider = overrides.provider || (allowRemote ? null : createProvider(config));
  const provider = new Proxy({}, {
    get(_, prop) {
      const target = (reqStorage.getStore() || getUserContext('local')).provider;
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
  const chooseFolder = overrides.pickFolder || pickFolder;
  const openEditor = overrides.openEditor || (allowRemote ? async () => {} : (folder) => openInVsCode(folder, { candidates: vsCodeCandidates({ ...process.env, VSCODE_PATH: config.vscodePath || process.env.VSCODE_PATH }) }));

  const proxyFor = (key) => new Proxy({}, {
    get(_, prop) {
      const target = (reqStorage.getStore() || getUserContext('local'))[key];
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
  const store = proxyFor('store');
  const settings = proxyFor('settings');
  const browser = proxyFor('browser');
  const trackers = proxyFor('trackers');
  const spaces = proxyFor('spaces');
  const pipeline = proxyFor('pipeline');
  const signIns = proxyFor('signIns');

  function getUserContext(userId) {
    if (userContexts.has(userId)) return userContexts.get(userId);
    const dataDir = allowRemote ? path.join(config.dataDir, 'users', userId) : config.dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    const uStore = createStore(dataDir);
    const uSettings = createSettings(dataDir);
    const uBrowser = createBrowser(dataDir);
    const uTrackers = Object.fromEntries(PLATFORMS.map((p) => [p.key, createBrowser(dataDir, allowRemote ? { profileName: `platform-${p.key}`, remoteSignIn: true } : { profileName: `platform-${p.key}`, signIn: signInBrowser })]));
    // Asana can be connected on Asana's own site (OAuth, official API) instead of a browser sign-in.
    const asanaApi = createAsanaApi(dataDir, { fetchImpl: overrides.asanaFetch, clientId: config.asanaClientId, clientSecret: config.asanaClientSecret });
    const asanaBrowser = uTrackers.asana;
    uTrackers.asana = {
      ...asanaBrowser,
      api: asanaApi,
      async readUrl(url, options) {
        if (!asanaApi.hasToken()) return asanaBrowser.readUrl(url, options);
        const result = await asanaApi.check();
        return { title: 'Asana', text: result.ok ? `Connected to Asana through its API as ${result.name}.` : '', url, links: [], needsSignIn: !result.ok };
      },
      async readTaskPage(url, outDir) {
        if (!asanaApi.hasToken()) return asanaBrowser.readTaskPage(url, outDir);
        return asanaApi.readTask(url, outDir);
      },
      async forget() { asanaApi.remove(); return asanaBrowser.forget(); },
    };
    const uSpaces = { site: uBrowser, ...uTrackers };
    const uPlatform = (key) => {
      const known = PLATFORMS.find((p) => p.key === key);
      if (!known) throw new Error('Unknown platform');
      const saved = uSettings.read().platforms[key] || {};
      return { key, name: known.name, url: saved.url || known.home, connected: !!saved.connected, expired: !!saved.expired };
    };
    const uSavePlatform = (key, changes) => uSettings.update({ platforms: { ...uSettings.read().platforms, [key]: { ...uSettings.read().platforms[key], ...changes } } });
    const uNoteSignIn = (key, needsSignIn) => uSavePlatform(key, { connected: !needsSignIn, expired: needsSignIn && (uPlatform(key).connected || uPlatform(key).expired) });
    const uPlatformFor = (url) => PLATFORMS.find((p) => { const home = uPlatform(p.key).url; return home && new URL(home).host === new URL(url).host; })?.key;
    const claudeProvider = localProvider || createUserProvider(config, dataDir, () => uSettings.read().aiMode || 'login');
    const claudeUsable = async (status = () => claudeProvider.status?.()) => {
      if (!allowRemote && !uSettings.read().claudeConnected) return false;
      return !!((await status()) ?? { signedIn: true }).signedIn;
    };
    // Gemini answers by default; Claude (if connected) is an optional extra and the backup.
    const uProvider = createAiRouter({ claude: claudeProvider, gemini: geminiEngine, claudeUsable, preferred: () => (uSettings.read().aiPreferred === 'claude' ? 'claude' : 'gemini'), statusTtlMs: overrides.provider ? 0 : (allowRemote ? 20_000 : 2_000) });
    const uRequireClaude = async () => {
      if (!(await uProvider.info()).ready) throw new Error('No AI engine is ready. Add GEMINI_API_KEY (a free Google Gemini key) in the server\'s environment variables, or connect Claude (optional).');
    };
    const uPipeline = createPipeline({
      config: { ...config, dataDir },
      store: uStore,
      provider: uProvider,
      requireClaude: uRequireClaude,
      openEditor,
      autonomous: () => uSettings.read().autonomous !== false,
      browser: {
        ...uBrowser,
        readTaskPage: async (url, out, key) => {
          const used = key || uPlatformFor(url);
          const page = await (uTrackers[used] || uBrowser).readTaskPage(url, out);
          const site = connectable.find((p) => p.key === used)?.connect;
          const valid = page.needsSignIn && allowRemote && site?.session && (await uTrackers[used].sessionState(`${site.origin}${site.session}`)) === 'signed_in';
          if (used && page.needsSignIn && !valid) uNoteSignIn(used, true);
          return page;
        },
      },
    });
    uPipeline.recover();
    uPipeline.removeLeftovers();
    const uSignIns = Object.fromEntries(PLATFORMS.map((p) => [p.key, { signingIn: false, phase: '', error: '', detail: '', publicPage: false, window: null, job: null }]));
    const ctx = { store: uStore, settings: uSettings, browser: uBrowser, trackers: uTrackers, spaces: uSpaces, pipeline: uPipeline, provider: uProvider, signIns: uSignIns };
    userContexts.set(userId, ctx);
    return ctx;
  }

  const space = (req) => {
    const foundSpace = spaces[req.body?.space || req.query.space || 'site'];
    if (!foundSpace) throw new Error('Unknown browser screen');
    return foundSpace;
  };
  /** A platform's saved address and whether it is signed in. */
  const platform = (key) => {
    const known = PLATFORMS.find((p) => p.key === key);
    if (!known) throw new Error('Unknown platform');
    const saved = settings.read().platforms[key] || {};
    return { key, name: known.name, url: saved.url || known.home, connected: !!saved.connected, expired: !!saved.expired };
  };
  const savePlatform = (key, changes) => settings.update({ platforms: { ...settings.read().platforms, [key]: { ...settings.read().platforms[key], ...changes } } });
  /** What a read of a platform page says about its sign-in. */
  const noteSignIn = (key, needsSignIn) => savePlatform(key, { connected: !needsSignIn, expired: needsSignIn && (platform(key).connected || platform(key).expired) });
  const platformFor = (url) => PLATFORMS.find((p) => { const home = platform(p.key).url; return home && new URL(home).host === new URL(url).host; })?.key;

  const claudeState = async () => {
    const status = (await provider.status?.()) ?? { installed: true, signedIn: true };
    return { ...status, connected: (allowRemote || settings.read().claudeConnected) && status.signedIn, provider: provider.name, ...(allowRemote ? { mode: settings.read().aiMode || 'login', serverKey: !!config.anthropicApiKey } : {}) };
  };
  /** Work needs one AI engine, any one: Gemini by default, Claude only if it is connected. Claude is never required. */
  const requireClaude = async () => {
    if (!(await provider.info()).ready) throw new Error('No AI engine is ready. Add GEMINI_API_KEY (a free Google Gemini key) in the server\'s environment variables, or connect Claude (optional).');
  };

  const mustGet = (kind, id) => {
    const record = store.get(kind, id);
    if (!record) throw new Error(`${kind === 'tasks' ? 'Task' : 'Project'} not found`);
    return record;
  };
  const summary = (full) => {
    const { log, plan, changes, validation, fileChecks, diagnosisSeen, commandChecks, before, after, commands, history, backups, backup, ticketText, currentShots, steps, ...task } = full;
    return {
      ...task, hasChanges: !!changes?.length, files: touchedPaths(full),
      step: steps?.find((s) => s.state === 'running')?.label || '', progress: steps ? `${steps.filter((s) => ['done', 'warn', 'skipped'].includes(s.state)).length}/${steps.length}` : '',
      lastMessage: log.at(-1)?.message || '',
    };
  };
  const projectView = ({ profile, ...p }) => ({ ...p, frameworks: profile.frameworks, fileCount: profile.fileCount });

  // Tasks found on the tracker but not imported yet, kept for each person separately.
  const mine = () => reqStorage.getStore() || getUserContext('local');
  const found = () => (mine().found ||= []);
  const setFound = (list) => { mine().found = list; };
  const imported = (key) => store.list('tasks').some((t) => t.externalKey === key);
  const mark = (items) => items.map((t) => ({ ...t, imported: imported(t.key) }));

  // Several tickets can be started together; the workflow itself decides how many run at once.
  const background = (id, work) => {
    const note = (err) => { const task = store.get('tasks', id); if (task) pipeline.log(task, `Not started: ${err.message}`); };
    try { work().catch(note); } catch (err) { note(err); }
  };

  /** Reads the task list shown at a platform's saved address. */
  async function readList(key) {
    const { name, url } = platform(key);
    if (!url) throw new Error(`Enter the ${name} address first.`);
    if (trackers[key].api?.hasToken()) {
      const apiItems = mark((await trackers[key].api.listTasks()).map((t) => ({ ...t, platform: key })));
      noteSignIn(key, false);
      setFound([...found().filter((t) => t.platform !== key), ...apiItems]);
      console.log(`[auth:${key}] fetched ${apiItems.length} task(s) via API`);
      return apiItems;
    }
    const page = await trackers[key].readUrl(url);
    if (isPublicPage(page)) {
      console.log(`[auth:${key}] readList blocked: public homepage`);
      throw new Error(publicPageMessage(name));
    }
    const session = await siteSession(key);
    noteSignIn(key, page.needsSignIn && session !== 'signed_in');
    if (page.needsSignIn && session === 'signed_in') throw new Error(`You are signed in to ${name}, but this address asks to log in. Check the ${name} address.`);
    if (page.needsSignIn) {
      console.log(`[auth:${key}] readList blocked: ${page.signInWhy || 'sign-in required'}`);
      throw new Error(`Sign in to ${name} first (Log in to ${name}).`);
    }
    const items = mark((await extractTasks(page, provider)).map((t) => ({ ...t, platform: key })));
    setFound([...found().filter((t) => t.platform !== key), ...items]);
    console.log(`[auth:${key}] fetched ${items.length} task(s) from page`);
    return items;
  }
  async function checkForNewTasks() {
    if (!settings.read().autoCheck) return;
    const connected = PLATFORMS.filter((p) => platform(p.key).connected && platform(p.key).url);
    if (!connected.length) return;
    await requireClaude();
    for (const p of connected) await readList(p.key).catch(() => {});
  }
  const timer = setInterval(() => checkForNewTasks().catch(() => {}), 15 * 60_000);
  timer.unref();
  // The self-check looks after every ticket now and every five minutes after that.
  const healer = setInterval(() => { try { pipeline.selfCheck(); } catch { /* the next round tries again */ } }, 5 * 60_000);
  healer.unref();
  setTimeout(() => { try { pipeline.selfCheck(); } catch { /* the next round tries again */ } }, 8_000).unref();

  const app = express();
  app.disable('x-powered-by');
  if (allowRemote) app.set('trust proxy', config.trustProxyHops || 1);
  // Local only: refuse other host names (DNS rebinding) and requests made by other websites.
  app.use((req, res, next) => {
    const allowRemote = process.env.HOST === '0.0.0.0';
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    const origin = req.headers.origin;
    const badHost = !allowRemote && !['localhost', '127.0.0.1'].includes(host);
    const badOrigin = origin && (allowRemote
      ? origin !== `https://${req.headers.host}` && origin !== `http://${req.headers.host}` && !config.allowedOrigins.includes(origin)
      : !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin));
    if (badHost || badOrigin || (req.method !== 'GET' && req.headers['x-taskfixer'] !== '1')) {
      return res.status(403).json({ error: 'Request refused' });
    }
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; frame-src 'self' http://localhost:* http://127.0.0.1:*",
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()', 'Cross-Origin-Opener-Policy': 'same-origin',
      ...(allowRemote ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
      ...(req.path.startsWith('/api/') ? { 'Cache-Control': 'no-store' } : {}),
    });
    return next();
  });
  app.use(express.json({ limit: '50mb' }));

  // ---- Accounts (hosted). Every answer here is generic enough not to reveal which accounts exist.
  if (config.resetLinkEmail) {
    const link = userAuth.hostResetLink(config.resetLinkEmail);
    console.log(link
      ? `PASSWORD RESET LINK for ${config.resetLinkEmail} (works once, for 30 minutes):\n${link}\nDelete the RESET_LINK_EMAIL variable after using it.`
      : `PASSWORD RESET: there is no account for ${config.resetLinkEmail}. Check the spelling in RESET_LINK_EMAIL.`);
  }
  const ctxOf = (req) => ({ ip: req.ip });
  const authRoute = (fn) => async (req, res) => {
    try {
      res.json((await fn(req, res)) ?? { ok: true });
    } catch (err) {
      if (err.retryAfter) res.set('Retry-After', String(err.retryAfter));
      if (!err.status) console.error('auth error:', err.message);
      res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong. Please try again.', ...(err.code ? { code: err.code } : {}) });
    }
  };
  const signedIn = (req) => (allowRemote ? userAuth.readSession(req) : { id: 'local', username: 'local' });
  const mustBeSignedIn = (req) => {
    const user = signedIn(req);
    if (!user) throw Object.assign(new Error('Sign in required'), { status: 401 });
    return user;
  };
  app.get('/api/auth/me', (req, res) => {
    if (!allowRemote) return res.json({ user: { id: 'local', username: 'local' }, authRequired: false });
    const user = userAuth.readSession(req);
    return res.json({
      user: user && { id: user.id, username: user.username, email: user.email, name: user.name },
      storageWarning: storage.warning,
      authRequired: true, inviteRequired: userAuth.inviteRequired, mailEnabled: userAuth.mailEnabled, googleEnabled: userAuth.googleEnabled,
    });
  });
  const startSession = (res, user, req) => {
    userAuth.setCookie(res, userAuth.createSession(user, req), req);
    userAuth.trustDevice(res, user.id, req);
  };
  app.post('/api/auth/register', authRoute(async (req, res) => {
    const { user, needsVerification } = await userAuth.register(req.body || {}, ctxOf(req));
    if (user) startSession(res, user, req);
    return { user, needsVerification };
  }));
  app.post('/api/auth/login', authRoute(async (req, res) => {
    const user = await userAuth.login(req.body || {}, ctxOf(req));
    startSession(res, user, req);
    return { user };
  }));
  app.post('/api/auth/logout', (req, res) => {
    userAuth.endSession(req);
    userAuth.clearCookie(res, req);
    return res.json({ ok: true });
  });
  app.post('/api/auth/forgot', authRoute(async (req) => { await userAuth.forgot(req.body?.email, ctxOf(req)); }));
  app.post('/api/auth/reset', authRoute(async (req) => { await userAuth.reset(req.body?.token, req.body?.password); }));
  app.post('/api/auth/device/code', authRoute((req) => ({ code: userAuth.deviceCode(req.body?.email, req, ctxOf(req)) })));
  app.post('/api/auth/device/reset', authRoute(async (req) => { await userAuth.deviceReset(req.body || {}, req, ctxOf(req)); }));
  app.post('/api/auth/verify', authRoute(async (req, res) => {
    const user = userAuth.verifyEmail(req.body?.token);
    startSession(res, user, req);
    return { user };
  }));
  app.post('/api/auth/resend', authRoute(async (req) => { await userAuth.resend(req.body?.email, ctxOf(req)); }));
  app.post('/api/auth/password-check', (req, res) => res.json({ problems: passwordProblems(req.body?.password, req.body?.email) }));

  // Google sign-in: the person is sent to Google and comes back to the callback below.
  app.get('/api/auth/google/start', (req, res) => {
    try {
      const { url, cookie } = userAuth.googleStart(req, req.query.invite);
      res.append('Set-Cookie', cookie);
      return res.redirect(url);
    } catch (err) {
      return res.redirect(`/#/auth-error/${encodeURIComponent(err.status ? err.message : 'Google sign-in failed')}`);
    }
  });
  app.get('/api/auth/google/callback', async (req, res) => {
    try {
      const user = await userAuth.googleFinish(req.query, req);
      userAuth.clearOauthCookie(res);
      startSession(res, user, req);
      return res.redirect('/');
    } catch (err) {
      userAuth.clearOauthCookie(res);
      if (!err.status) console.error('google error:', err.message);
      return res.redirect(`/#/auth-error/${encodeURIComponent(err.status ? err.message : 'Google sign-in failed')}`);
    }
  });

  // Account settings: always about the signed-in person's own account.
  app.get('/api/account', authRoute((req) => { const u = mustBeSignedIn(req); return userAuth.profile(u.id, u.sessionId); }));
  app.post('/api/account/profile', authRoute((req) => { userAuth.updateName(mustBeSignedIn(req).id, req.body?.name); }));
  app.post('/api/account/password', authRoute(async (req, res) => { const u = mustBeSignedIn(req); await userAuth.changePassword(u.id, req.body?.current, req.body?.next, u.sessionId); userAuth.trustDevice(res, u.id, req); }));
  app.post('/api/account/sessions/revoke-others', authRoute((req) => { const u = mustBeSignedIn(req); userAuth.revokeOthers(u.id, u.sessionId); }));
  app.post('/api/account/delete', authRoute(async (req, res) => {
    const u = mustBeSignedIn(req);
    if (req.body?.confirm !== 'DELETE') throw Object.assign(new Error('Type DELETE to confirm'), { status: 400 });
    await userAuth.deleteAccount(u.id, req.body?.password);
    // Everything saved for this person goes with the account.
    for (const dir of [path.join(config.dataDir, 'users', u.id), path.join(config.projectsDir, u.id)]) fs.rmSync(dir, { recursive: true, force: true });
    userContexts.delete(u.id);
    userAuth.clearCookie(res, req);
  }));

  app.use(['/api', '/files', '/reads'], (req, res, next) => {
    if (!allowRemote) return reqStorage.run(getUserContext('local'), next);
    const user = userAuth.readSession(req);
    if (!user) return res.status(401).json({ error: 'Sign in required' });
    req.user = user;
    return reqStorage.run(getUserContext(user.id), next);
  });

  /** Platforms that are not signed in yet (shown as a reminder only; nothing is blocked). */
  const missingPlatforms = () => PLATFORMS.filter((p) => !platform(p.key).connected).map((p) => p.name);

  const handle = (fn) => async (req, res) => {
    try {
      res.json((await fn(req)) ?? { ok: true });
    } catch (err) {
      // File-system and network errors can name server paths; the person gets a plain message instead.
      const internal = /^E[A-Z]+$/.test(String(err.code || ''));
      if (internal) console.error('request error:', err.code, err.message);
      res.status(400).json({ error: internal ? 'Something went wrong on the server. Please try again.' : redact(err.message) });
    }
  };
  // Long operations run in the background; the page polls the task for progress.
  const start = (fn) => handle((req) => {
    const job = fn(req);
    job.catch(() => {});
    return Promise.race([job, new Promise((r) => setImmediate(r))]).then(() => ({ ok: true }));
  });
  /** Actions that change or send something need an explicit approval flag from the button you pressed. */
  const approved = (req) => {
    if (req.body.approved !== true) throw new Error('This action needs your approval');
  };

  app.get('/api/state', handle(async () => {
    // A sign-in that looked expired may still be good (the site was slow, or the server just restarted), so it is
    // checked again quietly now and then instead of asking for another login.
    for (const p of PLATFORMS) {
      const saved = platform(p.key);
      const si = signIns[p.key];
      if (saved.url && saved.expired && !si.signingIn && Date.now() - (si.lastRecheck || 0) > 10 * 60_000) {
        si.lastRecheck = Date.now();
        checkSignIn(p.key, saved.url).catch(() => {});
      }
    }
    return {
      claude: await claudeState(), ai: await provider.info(), settings: settings.read(),
      platforms: PLATFORMS.map((p) => {
        const saved = platform(p.key);
        const { signingIn, phase, error } = signIns[p.key];
        return { ...saved, hosted, viaToken: !!trackers[p.key].api?.hasToken(), oauth: !!(config.publicUrl && trackers[p.key].api?.oauthReady), signingIn, error, status: phase || (saved.connected ? 'connected' : saved.expired ? 'expired' : error ? 'failed' : 'not_connected') };
      }),
      model: { name: MODEL, effort: EFFORT, ignored: config.aiModel !== MODEL ? config.aiModel : '' },
      platformsReady: !missingPlatforms().length, missingPlatforms: missingPlatforms(),
      hosted, storage: { persistent: storage.persistent, warning: storage.warning }, newTasks: found().filter((t) => !t.imported).length, figma: !!config.figmaToken, dataDir: config.dataDir, backupDir: config.backupDir,
    };
  }));
  app.post('/api/settings', handle((req) => {
    const { autoCheck, autoAnalyze } = req.body;
    const changes = {};
    if (autoCheck !== undefined) changes.autoCheck = !!autoCheck;
    if (autoAnalyze !== undefined) changes.autoAnalyze = !!autoAnalyze;
    if (req.body.autonomous !== undefined) changes.autonomous = !!req.body.autonomous;
    settings.update(changes);
  }));

  // Claude: connects only when you press the button. Sign-in happens on Claude's own page.
  app.post('/api/claude/connect', handle(async (req) => {
    const status = await claudeState();
    if (!status.installed) throw new Error('Claude Code is not installed on this computer. Open Settings for the one-line install command.');
    if (status.signedIn) {
      settings.update({ claudeConnected: true });
      return { connected: true };
    }
    const started = await provider.signIn(String(req.body.email || '').trim());
    return { waiting: true, url: started?.url || '' };
  }));
  // Server only: the code the person copied from Claude's sign-in page goes straight to Claude Code.
  app.post('/api/claude/code', handle(async (req) => {
    const status = await provider.submitCode(req.body.code);
    if (status.signedIn) settings.update({ claudeConnected: true });
    return { signedIn: status.signedIn };
  }));
  app.post('/api/claude/mode', handle((req) => {
    const mode = req.body.mode;
    if (!['login', 'server'].includes(mode)) throw new Error('Unknown choice');
    if (mode === 'server' && !config.anthropicApiKey) throw new Error('This server has no shared Claude key');
    settings.update({ aiMode: mode });
  }));
  app.post('/api/ai/preferred', handle((req) => {
    const engine = req.body.engine === 'claude' ? 'claude' : 'gemini';
    settings.update({ aiPreferred: engine });
    return { preferred: engine };
  }));
  app.post('/api/claude/disconnect', handle(() => { settings.update({ claudeConnected: false }); }));
  app.post('/api/claude/logout', handle(async (req) => {
    approved(req);
    await provider.signOut();
    settings.update({ claudeConnected: false });
  }));

  // Platform sign-in: the platform's own login page opens in a normal window (or hosted live screen), using a browser profile kept for it alone.
  const idle = (key) => {
    if (signIns[key].signingIn) throw new Error(`Close the ${platform(key).name} window first.`);
  };
  const needsLoginMessage = (name, afterWindow) => hosted
    ? `${name} did not open as signed in for this server's browser. Being signed in on your own computer does not carry over, because this server runs its own private browser. Press "Log in to ${name}", sign in on the screen shown here once, then press "I've signed in". It is remembered for next time.`
    : `${name} ${afterWindow ? 'still ' : ''}asks you to sign in inside TaskFixer's browser profile. (Cookies from your everyday Chrome cannot be read directly.) Open the login page and finish signing in.`;
  /** The site's own answer about the sign-in, where it offers one. Page wording is only a fallback. */
  async function siteSession(key, checkUrl) {
    const site = connectable.find((p) => p.key === key)?.connect;
    const saved = checkUrl || platform(key).url;
    if (!site?.session || !saved) return 'unknown';
    const savedHost = new URL(saved).hostname.replace(/^www\./, '');
    const siteHost = new URL(site.origin).hostname.replace(/^www\./, '');
    if (savedHost !== siteHost) return 'unknown';
    return trackers[key].sessionState(`${site.origin}${site.session}`);
  }
  async function checkSignIn(key, url) {
    const name = platform(key).name;
    console.log(`[auth:${key}] checking session for ${name}`);
    const session = await siteSession(key, url);
    if (session !== 'unknown') {
      signIns[key].publicPage = false;
      noteSignIn(key, session === 'signed_out');
      signIns[key].detail = session === 'signed_out' ? `${name} says this sign-in is no longer valid.` : '';
      console.log(`[auth:${key}] session API result: ${session}`);
      return session === 'signed_in';
    }
    const page = await trackers[key].readUrl(url, { quick: true });
    signIns[key].publicPage = isPublicPage(page);
    if (signIns[key].publicPage) {
      savePlatform(key, { connected: false });
      signIns[key].detail = publicPageMessage(name);
      console.log(`[auth:${key}] detected public homepage — not confirmed signed in`);
      return false;
    }
    noteSignIn(key, page.needsSignIn);
    const safeFinalUrl = redact(page.url || url).split('?')[0];
    signIns[key].detail = page.needsSignIn ? `Opened ${safeFinalUrl} and found ${page.signInWhy || 'a sign-in page'}.` : '';
    console.log(`[auth:${key}] page check result: ${page.needsSignIn ? `signed_out (${page.signInWhy})` : 'signed_in'} at ${safeFinalUrl}`);
    return !page.needsSignIn;
  }
  function signIn(key, address, again = false) {
    const { name } = platform(key);
    const url = typedUrl(address);
    const window = new AbortController();
    Object.assign(signIns[key], { signingIn: true, phase: again ? 'reconnecting' : 'connecting', error: '', detail: '', window });
    // A window left open for a quarter of an hour is closed and checked.
    const timeout = setTimeout(() => window.abort(), 15 * 60_000);
    timeout.unref();
    // On the server's screen: start on the login page itself, and finish by itself where the site can say who is signed in.
    const site = connectable.find((p) => p.key === key)?.connect;
    const bare = (u) => new URL(u).hostname.replace(/^www\./, '');
    const known = hosted && !!site && bare(url) === bare(site.origin);
    const first = known && site.login && new URL(url).pathname === '/' ? site.login : url;
    const job = trackers[key].openSignIn(first, window.signal, () => { signIns[key].phase = 'authenticating'; }, { sessionUrl: known && site.session ? `${site.origin}${site.session}` : '' })
      .then(async (screen) => {
        signIns[key].phase = 'connecting';
        const liveUrl = (await trackers[key].live?.info?.())?.url;
        const signedInAt = signedInAddress(url, liveUrl);
        const target = signedInAt || url;
        console.log(`[auth:${key}] sign-in finished, checking target`);
        const ok = await checkSignIn(key, target);
        if (ok && signedInAt) savePlatform(key, { url: signedInAt });
        if (!ok) signIns[key].error = signIns[key].publicPage ? signIns[key].detail : `${needsLoginMessage(name, true)} ${signIns[key].detail || ''}`.trim();
        else signIns[key].error = '';
        // Say what really happened when the person ended up on Google's refusal page.
        if (!ok && hosted && (screen?.google || /^https:\/\/accounts\.google\.com\//.test(liveUrl || ''))) {
          signIns[key].error = `Google does not allow sign-in on this screen. Use your ${name} email and password instead.`;
          console.log(`[auth:${key}] sign-in stopped at Google, which refuses server browsers`);
        }
      })
      .catch((err) => {
        console.log(`[auth:${key}] sign-in error: ${redact(err.message).split('\n')[0]}`);
        signIns[key].error = redact(err.message).split('\n')[0];
      })
      .finally(() => {
        clearTimeout(timeout);
        Object.assign(signIns[key], { signingIn: false, phase: '', window: null, job: null });
      });
    signIns[key].job = job;
  }
  const addressOf = (req) => {
    const { key } = req.params;
    const address = req.body.url || platform(key).url;
    if (!address) throw new Error(`Enter the ${platform(key).name} address first.`);
    return typedUrl(address);
  };
  app.post('/api/platforms/:key/address', handle((req) => {
    const { key } = req.params;
    platform(key);
    const url = req.body.url ? typedUrl(req.body.url) : '';
    // A saved sign-in belongs to one website.
    const moved = url && platform(key).url && new URL(url).host !== new URL(platform(key).url).host;
    savePlatform(key, { url, ...(moved || !url ? { connected: false, expired: false } : {}) });
  }));
  app.post('/api/platforms/:key/signin', handle((req) => {
    const url = addressOf(req);
    const { key } = req.params;
    if (signIns[key].signingIn) return;
    savePlatform(key, { url });
    signIn(key, url, platform(key).expired);
  }));
  // "I've signed in": closes the window this tool opened, waits for the redirect/session check to finish, and returns the fresh status.
  app.post('/api/platforms/:key/check', handle(async (req) => {
    const url = addressOf(req);
    const { key } = req.params;
    if (signIns[key].signingIn) {
      const activeJob = signIns[key].job;
      signIns[key].window?.abort();
      if (activeJob) await activeJob.catch(() => {});
      const saved = platform(key);
      return { ok: true, connected: saved.connected, error: signIns[key].error || '', detail: signIns[key].detail || '' };
    }
    Object.assign(signIns[key], { signingIn: true, phase: 'connecting', error: '', detail: '' });
    try {
      const ok = await checkSignIn(key, url);
      if (!ok) signIns[key].error = signIns[key].publicPage ? signIns[key].detail : `${needsLoginMessage(platform(key).name, false)} ${signIns[key].detail || ''}`.trim();
      const saved = platform(key);
      return { ok: true, connected: saved.connected, error: signIns[key].error || '', detail: signIns[key].detail || '' };
    } catch (err) {
      signIns[key].error = redact(err.message).split('\n')[0];
      return { ok: false, connected: false, error: signIns[key].error };
    } finally {
      Object.assign(signIns[key], { signingIn: false, phase: '' });
    }
  }));
  // Use Another Account: forgets only this platform's saved sign-in, then opens its login page again.
  app.post('/api/platforms/:key/another', handle(async (req) => {
    approved(req);
    const url = addressOf(req);
    const { key } = req.params;
    idle(key);
    Object.assign(signIns[key], { signingIn: true, error: '' });
    try {
      await trackers[key].forget();
      savePlatform(key, { url, connected: false, expired: false });
      signIn(key, url, true);
    } catch (err) {
      signIns[key].signingIn = false;
      throw err;
    }
  }));
  // "Connect Asana": the person signs in and approves on Asana's own site, in their own browser, and Asana sends them back here.
  const pendingAsana = new Map();
  const asanaRedirect = () => `${config.publicUrl}/api/platforms/asana/oauth/callback`;
  app.get('/api/platforms/asana/oauth/start', (req, res) => {
    if (!config.publicUrl || !trackers.asana.api.oauthReady) return res.redirect('/#/signin/asana');
    for (const [k, v] of pendingAsana) if (v.expires < Date.now()) pendingAsana.delete(k);
    const state = crypto.randomBytes(24).toString('base64url');
    const verifier = crypto.randomBytes(48).toString('base64url');
    pendingAsana.set(state, { verifier, user: req.user?.id || 'local', expires: Date.now() + 10 * 60_000 });
    return res.redirect(trackers.asana.api.authorizeUrl({ redirectUri: asanaRedirect(), state, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }));
  });
  app.get('/api/platforms/asana/oauth/callback', async (req, res) => {
    const pending = pendingAsana.get(String(req.query.state || ''));
    pendingAsana.delete(String(req.query.state || ''));
    try {
      // The answer counts only for the account that started it.
      if (!pending || pending.expires < Date.now() || pending.user !== (req.user?.id || 'local')) throw new Error('This Asana connection expired. Try again.');
      if (req.query.error || !req.query.code) throw new Error('Asana was not connected. Press Connect and choose Allow.');
      await trackers.asana.api.finishOAuth({ code: String(req.query.code), redirectUri: asanaRedirect(), verifier: pending.verifier });
      savePlatform('asana', { url: ASANA_HOME, connected: true, expired: false });
      signIns.asana.error = '';
    } catch (err) {
      console.log(`[auth:asana] connect failed: ${redact(err.message).split('\n')[0]}`);
      signIns.asana.error = redact(err.message).split('\n')[0];
    }
    return res.redirect('/#/signin/asana');
  });
  // Asana through the person's own access token: checked with Asana before it is saved, never returned to the page.
  app.post('/api/platforms/asana/token', handle(async (req) => {
    const info = await trackers.asana.api.connect(req.body.token);
    savePlatform('asana', { url: platform('asana').url || ASANA_HOME, connected: true, expired: false });
    signIns.asana.error = '';
    return { ok: true, name: info.name };
  }));
  app.post('/api/platforms/asana/token/remove', handle((req) => {
    approved(req);
    trackers.asana.api.remove();
    savePlatform('asana', { connected: false, expired: false });
  }));
  app.post('/api/platforms/:key/disconnect', handle(async (req) => {
    approved(req);
    const { key } = req.params;
    platform(key);
    idle(key);
    await trackers[key].forget();
    savePlatform(key, { connected: false, expired: false });
    signIns[key].error = '';
  }));

  const reads = path.join(config.dataDir, 'reads');
  // Onboarding, step 2: the ticket link is kept only after this person's own sign-in has really opened it.
  app.post('/api/onboarding/ticket', handle(async (req) => {
    const key = 'opusmaker';
    const { name, url: home, connected } = platform(key);
    if (!connected) throw new Error(`Connect ${name} first.`);
    const url = typedUrl(req.body.url);
    const wanted = new URL(url);
    if (wanted.host.replace(/^www\./, '') !== new URL(home).host.replace(/^www\./, '')) throw new Error(`That is not a ${name} link. It should start with ${new URL(home).origin}.`);
    if (wanted.pathname === '/' && !wanted.hash) throw new Error('That is the home page. Open your project ticket and copy its full address.');
    idle(key);
    const dir = path.join(reads, newId());
    try {
      const page = await trackers[key].readTaskPage(url, dir);
      if (page.needsSignIn) throw new Error(`${name} asked to log in when opening this link. Connect ${name} again.`);
      if (new URL(page.url || url).pathname.replace(/\/$/, '') !== wanted.pathname.replace(/\/$/, '')) throw new Error(`${name} opened a different page for this link. Check that your account can see this ticket.`);
      if (/\b(404|page not found|ticket not found|access denied|not authori[sz]ed|forbidden)\b/i.test(`${page.title} ${page.text.slice(0, 500)}`)) throw new Error(`${name} says this ticket cannot be found or opened with your account.`);
      const ticketLink = { url, title: String(page.title || url).slice(0, 200), verifiedAt: new Date().toISOString() };
      settings.update({ ticketLink });
      return { ticketLink };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }));

  // Projects
  app.get('/api/projects', handle(() => store.list('projects').map(projectView)));
  app.post('/api/pick-folder', handle(async () => {
    if (hosted) throw new Error('This server has no folder window. Add the project from its Git repository address instead.');
    return { folder: await chooseFolder() };
  }));
  // On a server, a project can only live in the signed-in user's own projects folder, never at an arbitrary path.
  const userProjects = (req) => path.join(config.projectsDir, userAuth.readSession(req).id);
  const run = (command, args, options = {}) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, env: { PATH: process.env.PATH, HOME: process.env.HOME, GIT_TERMINAL_PROMPT: '0' } });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('The Git download took too long and was stopped')); }, 180_000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(e.code === 'ENOENT' ? 'Git is not installed on this server' : e.message)); });
    child.on('close', (code) => { clearTimeout(timer); return code === 0 ? resolve(out) : reject(new Error(err.trim().split('\n').pop() || `Git failed (${code})`)); });
  });
  const REPO_URL = /^https:\/\/(github\.com|gitlab\.com|bitbucket\.org)\/[\w.-]+\/[\w.-]+?(\.git)?\/?$/;
  // Hosted projects come from a public Git repository. TaskFixer never pushes; the changes are downloaded as a patch.
  app.post('/api/projects/git', handle(async (req) => {
    if (!hosted) throw new Error('Choose a folder instead');
    const url = String(req.body.url || '').trim();
    if (!REPO_URL.test(url)) throw new Error('Enter a public repository address such as https://github.com/owner/repo');
    const id = newId();
    const dest = path.join(userProjects(req), id);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try {
      const branch = String(req.body.branch || '').trim();
      if (branch && !/^[\w./-]{1,100}$/.test(branch)) throw new Error('That branch name is not valid');
      await run('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=never', 'clone', '--depth', '1', '--no-tags', '--single-branch', ...(branch ? ['--branch', branch] : []), '--', url, dest]);
      const name = String(req.body.name || '').trim() || url.replace(/\.git$/, '').split('/').pop();
      const project = pipeline.addProject({ name, folder: dest, devUrl: req.body.devUrl, aiConsent: req.body.aiConsent });
      return projectView(project);
    } catch (err) {
      fs.rmSync(dest, { recursive: true, force: true });
      throw err;
    }
  }));
  // A folder chosen on the person's own computer is sent through the browser (its own folder window) in batches.
  // Secrets, dependencies and build output are never accepted, and every path is checked to stay inside the project.
  const uploads = new Map();
  const UP = { files: 5000, bytes: 150 * 1024 * 1024, one: 5 * 1024 * 1024 };
  const SKIP_UP = /(^|\/)(node_modules|\.git|dist|build|out|\.next|\.cache|coverage|vendor|\.svn|\.idea)(\/|$)/;
  const upload = (req) => {
    const u = uploads.get(req.params.id);
    if (!u || u.user !== req.user.id) throw new Error('This upload is not open any more. Choose the folder again.');
    return u;
  };
  app.post('/api/projects/upload/start', handle((req) => {
    if (!hosted) throw new Error('Choose a folder instead');
    for (const [k, u] of uploads) if (Date.now() - u.at > 3_600_000) { fs.rmSync(u.dest, { recursive: true, force: true }); uploads.delete(k); }
    const id = newId();
    const dest = path.join(userProjects(req), id);
    fs.mkdirSync(dest, { recursive: true });
    uploads.set(id, { user: req.user.id, dest, files: 0, bytes: 0, skipped: 0, at: Date.now() });
    return { id, limits: UP };
  }));
  app.post('/api/projects/upload/:id/files', handle((req) => {
    const u = upload(req);
    u.at = Date.now();
    const list = Array.isArray(req.body.files) ? req.body.files.slice(0, 400) : [];
    for (const f of list) {
      try {
        const rel = normalizeRel(String(f.path));
        const body = Buffer.from(String(f.data || ''), 'base64');
        if (SKIP_UP.test(rel) || isSecretPath(rel) || body.length > UP.one) { u.skipped += 1; continue; }
        if (u.files + 1 > UP.files || u.bytes + body.length > UP.bytes) throw new Error(`The folder is too big (limit ${UP.files} files and ${Math.round(UP.bytes / 1048576)} MB, not counting node_modules and build folders).`);
        const full = path.join(u.dest, rel);
        if (!isInside(u.dest, full)) { u.skipped += 1; continue; }
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, body);
        u.files += 1;
        u.bytes += body.length;
      } catch (err) {
        if (/too big/.test(err.message)) { fs.rmSync(u.dest, { recursive: true, force: true }); uploads.delete(req.params.id); throw err; }
        u.skipped += 1;
      }
    }
    return { files: u.files, skipped: u.skipped };
  }));
  app.post('/api/projects/upload/:id/cancel', handle((req) => {
    const u = uploads.get(req.params.id);
    if (u && u.user === req.user.id) { fs.rmSync(u.dest, { recursive: true, force: true }); uploads.delete(req.params.id); }
  }));
  app.post('/api/projects/upload/:id/finish', handle(async (req) => {
    const u = upload(req);
    try {
      if (!u.files) throw new Error('No project files were found in that folder.');
      // A starting copy is committed so the changes can be downloaded as a patch, like a repository project.
      const git = (...args) => run('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=TaskFixer', '-c', 'user.email=taskfixer@localhost', ...args], { cwd: u.dest });
      await git('init', '-q');
      await git('add', '-A');
      await git('commit', '-q', '-m', 'Original files', '--no-gpg-sign');
      const name = String(req.body.name || '').trim() || String(req.body.folderName || '').trim() || 'Project';
      const project = pipeline.addProject({ name: name.slice(0, 100), folder: u.dest, devUrl: req.body.devUrl, aiConsent: req.body.aiConsent });
      uploads.delete(req.params.id);
      return { ...projectView(project), skipped: u.skipped };
    } catch (err) {
      fs.rmSync(u.dest, { recursive: true, force: true });
      uploads.delete(req.params.id);
      throw err;
    }
  }));
  // The changes made to a hosted project, as a patch to apply to the repository (git apply).
  app.get('/api/projects/:id/patch', async (req, res) => {
    try {
      const project = mustGet('projects', req.params.id);
      const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
      await run('git', ['add', '-A', '-N'], { cwd: root });
      const patch = await run('git', ['diff', '--no-color', '--binary'], { cwd: root });
      res.set({ 'Content-Type': 'text/x-diff; charset=utf-8', 'Content-Disposition': `attachment; filename="${project.name.replace(/[^\w.-]+/g, '_')}.patch"` }).send(patch);
    } catch (err) {
      res.status(400).json({ error: redact(err.message) });
    }
  });
  const openProject = (project) => openEditor(assertProjectRoot(project.folder, config.dataDir, config.backupDir));
  app.post('/api/projects', handle(async (req) => {
    if (hosted && !(typeof req.body.folder === 'string' && isInside(userProjects(req), path.resolve(req.body.folder)))) {
      throw new Error('Add the project from its Git repository address.');
    }
    const project = pipeline.addProject(req.body);
    // A missing VS Code must not stop the folder from being added.
    const editorError = await openProject(project).then(() => '', (err) => err.message);
    return { ...projectView(project), editorError };
  }));
  app.post('/api/projects/:id/open', handle(async (req) => { await openProject(mustGet('projects', req.params.id)); }));
  app.post('/api/projects/:id', handle((req) => {
    const project = mustGet('projects', req.params.id);
    if (req.body.name !== undefined) project.name = String(req.body.name).trim().slice(0, 100) || project.name;
    if (req.body.devUrl !== undefined) project.devUrl = req.body.devUrl ? typedUrl(req.body.devUrl) : '';
    store.save('projects', project);
    // Tasks that never had a website get the project's one.
    for (const task of store.list('tasks').filter((t) => t.projectId === project.id && !t.pageUrls.length && project.devUrl)) {
      store.save('tasks', { ...task, pageUrls: [project.devUrl] });
    }
  }));
  app.get('/api/projects/:id/files', handle((req) => {
    const project = mustGet('projects', req.params.id);
    project.profile = analyzeProject(assertProjectRoot(project.folder, config.dataDir, config.backupDir), project.profile);
    store.save('projects', project);
    return { files: project.profile.files };
  }));
  app.get('/api/projects/:id/file', handle((req) => {
    const project = mustGet('projects', req.params.id);
    const file = normalizeRel(String(req.query.path));
    if (isSecretPath(file) || !project.profile.files.includes(file)) throw new Error('This file is private or not part of the project');
    const full = resolveInside(project.folder, file);
    if (fs.statSync(full).size > 400_000) throw new Error('This file is too large to show');
    return { path: file, text: redact(fs.readFileSync(full, 'utf8')) };
  }));

  // Tasks
  app.get('/api/tasks', handle(() => store.list('tasks').map(summary)));
  app.post('/api/tasks', handle((req) => summary(pipeline.createTask(req.body))));
  // The files a task changed, exactly as they are, so the person's own browser can save them into their folder.
  app.get('/api/tasks/:id/changed', handle((req) => {
    const task = mustGet('tasks', req.params.id);
    const project = mustGet('projects', task.projectId);
    const backups = task.backups?.length ? task.backups : [task.backup].filter(Boolean);
    const paths = [...new Set([...(task.changes || []), ...backups.flatMap((b) => b.changes || [])].map((c) => normalizeRel(c.path)))].filter((p) => !isSecretPath(p));
    const read = (full) => (fs.existsSync(full) ? fs.readFileSync(full).toString('base64') : null);
    const original = (file) => {
      // The oldest copy is the file as it was before this task.
      for (const backup of backups) {
        const copy = path.join(backup.dir, 'files', file);
        if (fs.existsSync(copy)) return read(copy);
      }
      return null;
    };
    return { files: paths.map((p) => ({ path: p, original: original(p), current: read(resolveInside(project.folder, p)) })) };
  }));
  app.get('/api/tasks/:id', handle((req) => {
    const task = mustGet('tasks', req.params.id);
    const project = mustGet('projects', task.projectId);
    // A ticket that failed before the diagnosis existed gets its cause worked out now.
    if (['verification_failed', 'ready_for_push'].includes(task.status) && !task.diagnosis?.length && [...(task.validation || []), ...(task.fileChecks || [])].some((c) => c.status === 'fail' || (c.name === 'Dependency' && c.status === 'warn'))) {
      try { task.diagnosis = pipeline.diagnoseTask(task); pipeline.recordProblems(task); store.save('tasks', task); } catch { /* shown without a diagnosis */ }
    }
    return { ...task, project: projectView(project), scripts: listScripts(project.folder) };
  }));
  app.post('/api/tasks/analyze-many', handle(async (req) => {
    await requireClaude();
    (req.body.ids || []).filter((id) => ['pending', 'failed', 'reverted', 'verified'].includes(mustGet('tasks', id).status)).forEach((id) => background(id, () => pipeline.analyze(id)));
  }));
  app.post('/api/tasks/fix-many', handle(async (req) => {
    approved(req);
    await requireClaude();
    const ids = (req.body.ids || []).filter((id) => { const t = mustGet('tasks', id); return ['pending', 'failed', 'reverted', 'verified'].includes(t.status) && (!t.changes?.length || t.restored); });
    ids.forEach((id) => background(id, () => pipeline.autofix(id)));
    return { started: ids.length };
  }));
  // "Work on More Tickets": each ticket gets its own task and runs on its own; they do not wait for each other.
  const figmaLink = (value) => {
    const link = String(value || '').trim();
    if (!link) return '';
    const url = typedUrl(link);
    parseFigmaUrl(url);
    return url;
  };
  app.post('/api/tasks/:id/figma', handle((req) => {
    const task = mustGet('tasks', req.params.id);
    if (['queued', 'analyzing', 'in_progress', 'pushed', 'verifying'].includes(task.status)) throw new Error('Wait until this ticket has finished working');
    const url = figmaLink(req.body.url);
    // The old picture of the design must not be used for the new link.
    fs.rmSync(path.join(pipeline.artifacts(task.id), 'figma'), { recursive: true, force: true });
    task.unread = (task.unread || []).filter((u) => u.url !== task.figmaUrl);
    Object.assign(task, { figmaUrl: url, figmaRemoved: !url });
    store.save('tasks', task);
    pipeline.log(task, url ? 'Figma link saved' : 'Figma link removed');
  }));
  app.post('/api/run', handle(async (req) => {
    approved(req);
    await requireClaude();
    const tickets = (req.body.tickets || []).slice(0, 20);
    if (!tickets.length) throw new Error('Add at least one ticket');
    // All of them are checked before any is started.
    for (const [i, t] of tickets.entries()) {
      if (!t.projectId) throw new Error(`Ticket ${i + 1}: choose a project folder`);
      mustGet('projects', t.projectId);
      if (!t.link && !String(t.text || '').trim()) throw new Error(`Ticket ${i + 1}: add a ticket link or the request`);
      figmaLink(t.figma);
    }
    const ids = tickets.map((t) => {
      const task = pipeline.createTask({
        projectId: t.projectId, platform: t.link ? t.platform : '', taskUrl: t.link ? typedUrl(t.link) : '', description: String(t.text || '').trim(),
        title: String(t.title || '').trim() || (t.link ? t.link : ''), readId: t.readId, attachments: t.attachments, figmaUrl: figmaLink(t.figma),
      });
      background(task.id, () => pipeline.autofix(task.id));
      return task.id;
    });
    return { ids };
  }));
  app.post('/api/tasks/:id/website', handle((req) => {
    const task = mustGet('tasks', req.params.id);
    task.pageUrls = req.body.url ? [typedUrl(req.body.url)] : [];
    store.save('tasks', task);
  }));
  app.post('/api/tasks/:id/analyze', start((req) => pipeline.analyze(req.params.id, req.body.answers)));
  app.post('/api/tasks/:id/autofix', start((req) => { approved(req); return pipeline.autofix(req.params.id, req.body.answers); }));
  app.post('/api/tasks/:id/approve', start((req) => { approved(req); return pipeline.approve(req.params.id, req.body); }));
  app.post('/api/tasks/:id/reject', handle((req) => { pipeline.reject(req.params.id); }));
  app.post('/api/tasks/:id/verify', start((req) => { approved(req); return pipeline.verify(req.params.id); }));
  app.post('/api/tasks/:id/terminal', handle((req) => { const entry = pipeline.proposeCommand(req.params.id, req.body.command, 'you'); store.save('tasks', mustGet('tasks', req.params.id)); return entry; }));
  app.post('/api/tasks/:id/terminal/:cid/run', handle(async (req) => { approved(req); return pipeline.runTerminal(req.params.id, req.params.cid); }));
  app.post('/api/tasks/:id/terminal/:cid/cancel', handle((req) => { pipeline.cancelCommand(req.params.id, req.params.cid); }));
  app.post('/api/selfcheck', handle(() => ({ notes: pipeline.selfCheck() })));
  app.post('/api/tasks/:id/autorepair', start((req) => { approved(req); return pipeline.autoRepair(req.params.id); }));
  app.post('/api/tasks/:id/fix', start((req) => { approved(req); return pipeline.fixProblems(req.params.id); }));
  app.post('/api/tasks/:id/install', handle(async (req) => { approved(req); if (req.body.finding === 'all') await pipeline.installAll(req.params.id); else await pipeline.installDependency(req.params.id, String(req.body.finding || ''), req.body.option); }));
  app.post('/api/tasks/:id/followup', start((req) => { approved(req); return pipeline.followup(req.params.id, req.body.instruction); }));

  // One chat per ticket, kept with that ticket only.
  const chatOf = (id) => store.get('chats', id) || { id, createdAt: new Date().toISOString(), messages: [] };
  const BUSY_NOW = (task) => ['queued', 'analyzing', 'in_progress', 'pushed', 'verifying'].includes(task.status);
  app.get('/api/tasks/:id/chat', handle((req) => ({ messages: chatOf(mustGet('tasks', req.params.id).id).messages })));
  app.post('/api/tasks/:id/chat', handle(async (req) => {
    await requireClaude();
    const task = mustGet('tasks', req.params.id);
    const project = mustGet('projects', task.projectId);
    const text = String(req.body.text || '').trim().slice(0, 4000);
    if (!text) throw new Error('Type a message');
    const chat = chatOf(task.id);
    const record = JSON.stringify({
      title: task.title, platform: platformName(task.platform), link: task.taskUrl, status: task.status,
      request: task.description?.slice(0, 5000), analysis: task.analysis, answers: task.answers, openQuestions: task.questions,
      filesModified: (task.changes || []).map((c) => ({ path: c.path, why: c.reason })), figma: task.figmaUrl, screenshotsNotRead: task.unread,
      history: (task.history || []).slice(-12), problems: task.issues, diagnosis: (task.diagnosis || []).map((f) => ({ problem: f.title, cause: f.cause, button: f.fix.label, resolved: !!f.resolved })), problemLog: task.problemLog, repairStopped: task.repairStop, checks: (task.validation || []).filter((c) => c.status !== 'pass').slice(0, 20), verification: task.review, error: task.error,
    });
    const talk = [...chat.messages.slice(-7), { role: 'user', text }].map((m) => `${m.role === 'user' ? 'Person' : 'You'}: ${m.text.slice(0, 2000)}`).join('\n\n');
    // The code differences are only sent when the question is about them.
    const diffs = /change|diff|code|file|why|what did|how/i.test(text) && task.changes?.length ? wrap('changes made', task.changes.map((c) => c.diff).join('\n').slice(0, 12_000)) : '';
    const files = {};
    let reply;
    // Up to four reading rounds. On the last one Claude must answer with what it has: asking for yet more files
    // used to end in "I could not answer that".
    const ROUNDS = 4;
    for (let round = 0; round < ROUNDS; round += 1) {
      const last = round === ROUNDS - 1;
      reply = parseJson(await provider.complete({
        quick: true,
        system: SYSTEM,
        prompt: `${TICKET_CHAT}\n\n${wrap('ticket record', record)}\n\n${diffs}\n\n${wrap('file list', project.profile.files.slice(0, 600).join('\n'))}\n\n${Object.entries(files).map(([f, s]) => wrap(`file ${f}`, s)).join('\n\n')}${last || round > 0 ? '\n\nYou have read the files you asked for. Answer now with what you have. Do not ask for more files: leave needFiles empty.' : ''}\n\nConversation:\n${talk}`,
      }));
      const wanted = (reply.needFiles || []).slice(0, 6).filter((f) => !files[f] && project.profile.files.includes(f) && !isSecretPath(f));
      if (!wanted.length || last) break;
      for (const f of wanted) files[f] = redact(fs.readFileSync(resolveInside(project.folder, f), 'utf8')).slice(0, 40_000);
    }
    const answer = { role: 'claude', text: String(reply.answer || 'I could not answer that.'), change: String(reply.change || '').slice(0, 2000), filesRead: Object.keys(files) };
    // A command from Claude is only a proposal: it waits in the Terminal tab for the person's approval, every time.
    if (reply.command) {
      try {
        const entry = pipeline.proposeCommand(task.id, String(reply.command).slice(0, 300), 'Claude');
        store.save('tasks', mustGet('tasks', task.id));
        answer.proposed = entry.id;
      } catch (err) { answer.refused = `Claude suggested a command that is not allowed: ${err.message}`; }
    }
    // The person's own message is the request: when it asks for work, the tool does the work.
    // A pasted report (a copied "Modified files" list, progress lines, an error report) is context, not an order to change code.
    const pasted = /^\s*(Modified files|Progress|Error report|What is wrong|Checking |Updating Ticket)/i.test(text) || (text.length > 400 && (text.match(/\bsrc\/[\w./-]+/g) || []).length >= 2);
    const asks = !pasted && /\b(fix|install|repair|solve|resolve|do it|do this|apply|go ahead|proceed|make|change|update|add|remove|replace|create|build|redesign|implement|correct|karo|kar do)\b/i.test(text) && !/^\s*(why|what|how|which|where|when|who|is|are|does|can you explain)\b/i.test(text);
    if (asks && settings.read().autonomous !== false && !BUSY_NOW(task)) {
      try {
        if (reply.do === 'repair' && task.changes?.length) { pipeline.kickRepair(task.id); answer.started = 'Started: installing what is missing, fixing the code and checking again. Watch the Progress list.'; }
        else if (answer.change && task.changes?.length) { pipeline.followupAndVerify(task.id, answer.change).catch(() => {}); answer.started = 'Started: making that change now. Watch the Progress list.'; }
        else if (task.changes?.length) {
          // Claude gave no instruction, but the person asked for work: the tool still acts. Open problems are repaired;
          // otherwise the person's own words, with the points a picture could not confirm, become the instruction.
          const open = (task.diagnosis || []).some((f) => !f.resolved) || (task.issues || []).length || task.status === 'verification_failed';
          if (open) pipeline.kickRepair(task.id);
          else pipeline.followupAndVerify(task.id, [text, ...(task.review?.unconfirmed || []).map((u) => `Check and fix if needed: ${u}`)].join('\n').slice(0, 3000)).catch(() => {});
          answer.started = open ? 'Started: fixing the open problems and checking again. Watch the Progress list.' : 'Started: checking those points and fixing what is wrong. Watch the Progress list.';
          if (!reply.answer) answer.text = answer.started;
        }
      } catch (err) { answer.started = `Could not start: ${err.message}`; }
    }
    // Read again: another message may have been added, or the ticket deleted, while Claude was answering.
    mustGet('tasks', task.id);
    const latest = chatOf(task.id);
    latest.messages = [...latest.messages, { role: 'user', text }, answer].slice(-60);
    store.save('chats', latest);
    return { messages: latest.messages };
  }));
  app.get('/api/projects/:id/report', handle((req) => {
    const project = mustGet('projects', req.params.id);
    return { markdown: projectReport(project, store.list('tasks').filter((t) => t.projectId === project.id)) };
  }));
  app.post('/api/tasks/:id/delete', handle((req) => { approved(req); pipeline.remove(req.params.id); }));
  // Removes a project from the tool with all of its tickets. The project folder itself is never touched.
  app.post('/api/projects/:id/delete', handle((req) => {
    approved(req);
    pipeline.trashProject(req.params.id);
  }));
  app.get('/api/deleted-projects', handle(() => store.list('deletedProjects').map((p) => ({ id: p.id, name: p.name, deletedAt: p.deletedAt }))));
  app.post('/api/deleted-projects/:id/restore', handle((req) => { pipeline.restoreProject(req.params.id); }));
  app.post('/api/deleted-projects/:id/forever', handle((req) => {
    approved(req);
    const project = pipeline.restoreProject(req.params.id);
    pipeline.removeProject(project.id);
    // On a server the folder is only TaskFixer's own copy, so it goes too (and leaves the database with it).
    if (hosted && isInside(userProjects(req), path.resolve(project.folder))) fs.rmSync(project.folder, { recursive: true, force: true });
  }));
  app.post('/api/tasks/:id/complete', handle((req) => { approved(req); pipeline.complete(req.params.id); }));
  app.post('/api/tasks/:id/restore', start((req) => { approved(req); return pipeline.restore(req.params.id, req.body); }));
  app.post('/api/tasks/:id/command', start((req) => { approved(req); return pipeline.runCommand(req.params.id, req.body.name); }));

  // Lightshot has no upload connection for other programs: the picture is saved for you to drag onto prnt.sc.
  app.post('/api/tasks/:id/screenshot', handle((req) => {
    const task = mustGet('tasks', req.params.id);
    const known = [...(task.before || []), ...(task.after || [])].flatMap((s) => [s.file, s.section]).filter(Boolean);
    if (!known.includes(req.body.file)) throw new Error('Choose one of this task’s screenshots');
    const saved = saveForSharing(resolveInside(pipeline.artifacts(task.id), req.body.file), path.join(config.backupDir, 'Screenshots'), `${task.title} ${task.id.slice(0, 4)}`);
    // Remembered, so that deleting the ticket removes this copy too.
    task.savedCopies = [...new Set([...(task.savedCopies || []), saved])];
    pipeline.log(task, `Screenshot saved for prnt.sc: ${saved}`);
    return { path: saved };
  }));
  app.post('/api/tasks/:id/link', handle((req) => {
    const task = mustGet('tasks', req.params.id);
    const url = checkSharedLink(req.body.url);
    task.shared = [...(task.shared || []), { url, at: new Date().toISOString() }];
    pipeline.log(task, `Link added by you: ${url}`);
  }));
  app.post('/api/tasks/:id/tracker-updated', handle((req) => {
    approved(req);
    const task = mustGet('tasks', req.params.id);
    task.trackerUpdatedAt = new Date().toISOString();
    pipeline.log(task, `You confirmed the ${platformName(task.platform) || 'ticket'} task was updated`);
  }));
  app.get('/api/tasks/:id/report', handle((req) => {
    const task = mustGet('tasks', req.params.id);
    return { markdown: reportMarkdown(task, mustGet('projects', task.projectId)) };
  }));

  // A ticket link: the page is opened and read, nothing on it is clicked or typed.
  const clearOldReads = () => {
    if (!fs.existsSync(reads)) return;
    for (const name of fs.readdirSync(reads)) {
      const dir = path.join(reads, name);
      if (Date.now() - fs.statSync(dir).mtimeMs > 24 * 60 * 60_000) fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  app.post('/api/tickets/read', handle(async (req) => {
    const key = req.body.platform;
    const { name } = platform(key);
    await requireClaude();
    idle(key);
    const url = typedUrl(req.body.url);
    clearOldReads();
    const readId = newId();
    const dir = path.join(reads, readId);
    try {
      const page = await trackers[key].readTaskPage(url, dir);
      if (page.needsSignIn) {
        noteSignIn(key, true);
        throw new Error(`The ticket link asks you to sign in. Log in to ${name} below, then try again.`);
      }
      const answer = parseJson(await provider.complete({
        light: true,
        system: SYSTEM,
        prompt: `${TICKET}\n\n${wrap('ticket page', page.text.slice(0, 30_000))}`,
        images: [{ file: page.screenshot, label: 'the ticket page' }, ...page.images.map((file, i) => ({ file, label: `screenshot ${i + 1} on the ticket` }))],
      }));
      const request = redact(String(answer.request || '')).trim().slice(0, 12_000);
      if (!request) throw new Error('No client request was found on this page. Open the link yourself and check it.');
      // Kept for an hour so that starting the fix does not open the ticket a second time.
      const screenshots = page.screenshots.map((s) => ({ ...s, file: path.basename(s.file) }));
      fs.writeFileSync(path.join(dir, 'read.json'), JSON.stringify({ url, at: Date.now(), page: { title: page.title, text: page.text, links: page.links, needsSignIn: false, screenshots, unread: page.unread } }));
      return {
        title: String(answer.title || page.title).slice(0, 200), request, readId, unread: page.unread,
        screenshots: screenshots.map((s) => ({ url: `/reads/${readId}/${s.file}`, source: s.source })),
      };
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw err;
    }
  }));
  app.get('/reads/:id/:file', (req, res) => {
    const { id, file } = req.params;
    const full = path.join(reads, id, file);
    if (!/^[a-f0-9]{16}$/.test(id) || !/^task-image-\d+\.(png|jpg|gif|webp)$/.test(file) || !fs.existsSync(full)) return res.status(404).end();
    return res.sendFile(full, { dotfiles: 'allow' });
  });

  // Task lists
  app.get('/api/platforms/found', handle(() => mark(found())));
  app.post('/api/platforms/:key/read', handle(async (req) => {
    await requireClaude();
    idle(req.params.key);
    if (req.body.url) savePlatform(req.params.key, { url: typedUrl(req.body.url) });
    return readList(req.params.key);
  }));
  app.post('/api/platforms/import', handle((req) => {
    approved(req);
    const { projectId, keys = [], analyze } = req.body;
    const project = mustGet('projects', projectId);
    const ids = [];
    for (const item of found().filter((t) => keys.includes(t.key) && !imported(t.key))) {
      const task = pipeline.createTask({
        projectId: project.id, title: item.title, description: item.description || item.title,
        // A link back to the list itself is not a page of its own, so it is not read again.
        taskUrl: item.taskUrl && item.taskUrl !== item.sourceUrl ? item.taskUrl : '',
        pageUrls: item.websiteUrl ? [item.websiteUrl] : [], external: item,
      });
      ids.push(task.id);
    }
    setFound(mark(found()));
    if (analyze) ids.forEach((id) => background(id, () => pipeline.analyze(id)));
    return { imported: ids.length };
  }));

  // Today's tickets: fetched by themselves, for the person's own day, and shown project by project.
  const FRESH_MS = 10 * 60_000;
  // Each read opens a browser. Only a few run at once, so many people at the same moment wait their turn instead of
  // filling the memory.
  const browserTurn = limit(Math.max(1, Number(process.env.BROWSER_JOBS) || 2));
  const RETRY_MS = 2 * 60_000;
  const connectedPlatforms = () => PLATFORMS.filter((p) => platform(p.key).connected);
  const readers = overrides.todayReaders || { opusmaker: (options) => readOpusToday(trackers.opusmaker, { ...options, origin: new URL(platform('opusmaker').url).origin }) };

  function refreshToday(timeZone) {
    const ctx = mine();
    ctx.todayZone = timeZone;
    if (ctx.todayRun) return ctx.todayRun;
    const date = dayKey(new Date(), timeZone);
    ctx.todayRun = reqStorage.run(ctx, () => browserTurn(async () => {
      const projects = new Set();
      const tickets = [];
      const errors = [];
      let read = 0;
      for (const { key, name } of connectedPlatforms()) {
        try {
          if (readers[key]) {
            const result = await readers[key]({ today: date, timeZone });
            result.projects.forEach((p) => projects.add(p));
            tickets.push(...result.tickets);
          } else {
            await requireClaude();
            for (const t of await readList(key)) {
              const project = t.project || name;
              projects.add(project);
              if (shownDay(t.created, date) === date) tickets.push({ key: t.key, id: t.id, title: t.title, description: t.description, project, url: t.taskUrl, created: t.created, platform: key });
            }
          }
          read += 1;
        } catch (err) {
          if (err.needsSignIn) noteSignIn(key, true);
          errors.push(`${name}: ${redact(err.message)}`);
        }
      }
      tickets.forEach((t) => projects.add(t.project || 'Other'));
      // A failed check keeps what was already fetched for this same day, never an earlier one.
      const before = ctx.today?.date === date ? ctx.today : null;
      ctx.today = read || !before
        ? { date, at: Date.now(), checked: read > 0, errors, projects: [...projects], tickets }
        : { ...before, at: Date.now(), errors };
    })).finally(() => { ctx.todayRun = null; });
    return ctx.todayRun;
  }
  const staleToday = (ctx, date) => ctx.today?.date !== date || Date.now() - ctx.today.at > (ctx.today.errors.length ? RETRY_MS : FRESH_MS);

  app.get('/api/today', handle((req) => {
    const timeZone = safeZone(String(req.query.tz || ''));
    const date = dayKey(new Date(), timeZone);
    const ctx = mine();
    const connected = connectedPlatforms().length > 0;
    if (connected && staleToday(ctx, date)) refreshToday(timeZone).catch(() => {});
    const now = ctx.today?.date === date ? ctx.today : null;
    const folders = settings.read().folders || {};
    const tasks = store.list('tasks');
    return {
      date, connected, loading: !!ctx.todayRun, checked: !!now?.checked, fetchedAt: now?.at || null, errors: now?.errors || [],
      projects: (now?.projects || []).map((name) => {
        const folder = folders[name] && store.get('projects', folders[name]);
        return {
          name, folder: folder ? { id: folder.id, name: folder.name } : null,
          tickets: now.tickets.filter((t) => (t.project || 'Other') === name).map((t) => {
            const task = tasks.find((x) => x.externalKey === t.key);
            return { ...t, task: task ? { id: task.id, status: task.status } : null };
          }),
        };
      }),
    };
  }));
  app.post('/api/today/refresh', handle((req) => { refreshToday(safeZone(String(req.body.tz || ''))).catch(() => {}); }));
  app.post('/api/today/folder', handle((req) => {
    const project = String(req.body.project || '').slice(0, 200);
    if (!project) throw new Error('Choose a project');
    mustGet('projects', req.body.projectId);
    settings.update({ folders: { ...settings.read().folders, [project]: req.body.projectId } });
  }));
  app.post('/api/today/fix', handle(async (req) => {
    approved(req);
    await requireClaude();
    const name = String(req.body.project || '');
    const folder = mustGet('projects', (settings.read().folders || {})[name]);
    const tickets = (mine().today?.tickets || []).filter((t) => (t.project || 'Other') === name && !imported(t.key));
    for (const t of tickets) {
      // The ticket's own page is read again by the workflow, with its screenshots.
      const task = pipeline.createTask({ projectId: folder.id, title: t.title, description: t.description || t.title, taskUrl: t.url || '', platform: t.platform,
        external: { key: t.key, id: t.id, project: name, sourceUrl: t.url, created: t.created } });
      background(task.id, () => pipeline.autofix(task.id));
    }
    return { started: tickets.length };
  }));
  // While the server is awake, everyone who has opened the page is kept up to date, including across midnight.
  const daily = setInterval(() => {
    for (const ctx of userContexts.values()) {
      if (!ctx.todayZone) continue;
      reqStorage.run(ctx, () => { if (connectedPlatforms().length && staleToday(ctx, dayKey(new Date(), ctx.todayZone))) refreshToday(ctx.todayZone).catch(() => {}); });
    }
  }, 15 * 60_000);
  daily.unref();

  // The browser screen inside the app
  app.get('/api/browser/stream', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    const screen = spaces[req.query.space || 'site'] || browser;
    const stop = screen.live.subscribe((data) => res.write(`data: ${JSON.stringify(data)}\n\n`));
    req.on('close', stop);
  });
  app.post('/api/browser/open', handle((req) => space(req).live.open(typedUrl(req.body.url))));
  app.post('/api/browser/navigate', handle((req) => space(req).live.navigate(req.body.action)));
  app.post('/api/browser/size', handle((req) => space(req).live.resize(req.body.size)));
  app.post('/api/browser/input', handle((req) => space(req).live.input(req.body)));

  // Chat: answers only. It has no way to change files or send anything.
  app.post('/api/chat', handle(async (req) => {
    await requireClaude();
    const { projectId, taskId, messages = [], includeScreen } = req.body;
    const project = projectId ? mustGet('projects', projectId) : null;
    const task = taskId ? mustGet('tasks', taskId) : null;
    const context = [
      project && wrap('project profile', JSON.stringify({ ...project.profile, files: undefined, fingerprint: undefined })),
      project && wrap('file list', project.profile.files.slice(0, 2000).join('\n')),
      task && wrap('task', JSON.stringify({ title: task.title, description: task.description, status: task.status, finding: task.finding, headline: task.headline })),
    ].filter(Boolean);
    const talk = messages.slice(-12).map((m) => `${m.role === 'user' ? 'Person' : 'You'}: ${String(m.text).slice(0, 4000)}`).join('\n\n');
    const images = [];
    let shot;
    if (includeScreen) {
      shot = path.join(config.dataDir, 'tmp', `${newId()}.png`);
      await browser.live.screenshot(shot);
      images.push({ file: shot, label: 'what is on the browser screen now' });
    }
    try {
      const files = {};
      let reply;
      for (let round = 0; round < 4; round += 1) {
        const last = round === 3;
        reply = parseJson(await provider.complete({
        quick: true,
          system: SYSTEM, images,
          prompt: `${CHAT}\n\n${context.join('\n\n')}\n\n${Object.entries(files).map(([f, s]) => wrap(`file ${f}`, s)).join('\n\n')}${round > 0 ? '\n\nYou have read the files you asked for. Answer now with what you have; leave needFiles empty.' : ''}\n\nConversation:\n${talk}`,
        }));
        const wanted = (project ? reply.needFiles || [] : []).slice(0, 10).filter((f) => !files[f] && project.profile.files.includes(f) && !isSecretPath(f));
        if (!wanted.length || last) break;
        for (const f of wanted) files[f] = redact(fs.readFileSync(resolveInside(project.folder, f), 'utf8')).slice(0, 60_000);
      }
      return { answer: String(reply.answer || 'I could not answer that.'), filesRead: Object.keys(files) };
    } finally {
      if (shot) fs.rmSync(shot, { force: true });
    }
  }));

  app.get('/files/:id/*', (req, res) => {
    try {
      if (!store.get('tasks', req.params.id)) throw new Error('missing');
      const file = resolveInside(pipeline.artifacts(req.params.id), req.params[0]);
      if (!/\.(png|jpe?g|gif|webp)$/i.test(file)) throw new Error('missing');
      res.sendFile(file, { dotfiles: 'allow' });
    } catch {
      res.status(404).end();
    }
  });

  const dist = path.join(APP_ROOT, 'web', 'dist');
  // The interface's script and styles are sent compressed (about a third of the size) and kept by the browser:
  // their names change whenever their content does.
  const packed = new Map();
  app.get(/^\/assets\/[\w.-]+\.(js|css)$/, (req, res, next) => {
    const file = path.join(dist, 'assets', path.basename(req.path));
    if (!packed.has(file)) {
      if (!fs.existsSync(file)) return next();
      packed.set(file, zlib.gzipSync(fs.readFileSync(file), { level: 9 }));
    }
    res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', Vary: 'Accept-Encoding' });
    if (!req.acceptsEncodings('gzip')) return next();
    res.set('Content-Encoding', 'gzip').type(path.extname(file)).send(packed.get(file));
  });
  app.use(express.static(dist, { setHeaders: (res, file) => { if (path.dirname(file) === path.join(dist, 'assets')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } }));
  app.get('/', (req, res) => res.status(503).send('Run "npm run build" first.'));

  // Anything not handled above (for example, a request body that is not valid JSON) gets a plain answer.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.type === 'entity.parse.failed' ? 400 : err.type === 'entity.too.large' ? 413 : 500;
    if (status === 500) console.error('unhandled error:', err.message);
    return res.status(status).json({ error: status === 500 ? 'Something went wrong. Please try again.' : 'That request could not be read.' });
  });

  const close = async () => { clearInterval(timer); clearInterval(healer); clearInterval(daily); await Promise.all(Object.values(spaces).map((b) => b.close())); };
  return { app, store, pipeline, settings, close, checkForNewTasks };
}
