// Browser QA of the whole connection flow: the real extension, two users, stand-in OpusMarker and Asana sites.
// Run: npm run build && npm run qa   (once: npx playwright install chromium)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
process.env.HOST = '0.0.0.0';
const { createApp } = await import('../../server/app.js');
const dead = new Set();
const site = (label, host) => new Promise((done) => {
  const s = http.createServer((q, r) => {
    const sid = (q.headers.cookie || '').match(/sid=([\w-]+)/)?.[1]; const user = sid && !dead.has(`${label}:${sid}`) ? sid.split('-')[0] : '';
    const send = (b, code = 200) => { r.writeHead(code, { 'content-type': 'text/html' }); r.end(`<!doctype html><title>${label}</title>${b}`); };
    const go = (to, h = {}) => { r.writeHead(302, { location: to, ...h }); r.end(); };
    const u = new URL(q.url, 'http://x');
    if (u.pathname === '/api/auth/get-session') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify(user ? { user: { name: user }, session: {} } : null)); }
    if (u.pathname === '/do') return go('/dashboard', { 'set-cookie': `sid=${u.searchParams.get('u')}; Path=/; HttpOnly; Max-Age=86400` });
    if (u.pathname === '/login') return send('<input type="password">');
    if (u.pathname === '/' && label === 'OpusSite') return send('<h1>Track tasks</h1><a href="/login">Log In</a>');
    if (!user) return go('/login');
    if (u.pathname === '/' || u.pathname === '/dashboard') return send('<h1>My tasks</h1><a href="/out">Sign out</a>');
    if (u.pathname === '/tickets/alice-7') return user === 'alice' ? send('<h1>Fix header for alice</h1>') : send('Access denied', 403);
    if (u.pathname === '/tickets/gone') return go('/dashboard');
    return send('Page not found', 404);
  });
  s.listen(0, host, () => done({ server: s, origin: `http://${host}:${s.address().port}` }));
});
const opus = await site('OpusSite', '127.0.0.1'); const asana = await site('AsanaSite', '127.0.0.2');
const connectSites = {
  opusmaker: { domain: '127.0.0.1', origin: opus.origin, login: `${opus.origin}/login`, session: '/api/auth/get-session' },
  asana: { domain: '127.0.0.2', origin: asana.origin, login: `${asana.origin}/login`, page: '/' },
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-e-'));
const config = { dataDir: path.join(dir, 's'), projectsDir: path.join(dir, 'p'), backupDir: path.join(dir, 'b'), port: 0, aiModel: 'x', vscodePath: '', publicUrl: '', allowedOrigins: [], trustProxyHops: 1 };
const deps = () => ({ connectSites, provider: { name: 'C', status: async () => ({ installed: true, signedIn: false }) }, gemini: { name: 'G', configured: () => false, models: ['m'], complete: async () => '{}' }, mailer: { enabled: false, send: async () => {} } });
let app; let server; let port = 0;
const start = async () => { app = createApp(config, deps()); server = await new Promise((r) => { const s = app.app.listen(port, '127.0.0.1', () => r(s)); }); port = server.address().port; };
const stop = async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); await app.close(); };
await start();
const base = `http://localhost:${port}`;
let fails = 0; const ok = (name, pass) => { console.log(pass ? 'PASS' : 'FAIL', name); if (!pass) fails += 1; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// the extension exactly as a user downloads it
fs.writeFileSync(path.join(dir, 'e.zip'), Buffer.from(await (await fetch(`${base}/taskfixer-connect.zip`)).arrayBuffer()));
fs.mkdirSync(path.join(dir, 'ext'));
if (process.platform === 'win32') execFileSync('tar', ['-xf', path.join(dir, 'e.zip'), '-C', path.join(dir, 'ext')]);
else execFileSync('unzip', ['-q', path.join(dir, 'e.zip'), '-d', path.join(dir, 'ext')]);
const errors = [];
const person = async (name, withExtension = true) => {
  const ctx = await chromium.launchPersistentContext(path.join(dir, `profile-${name}`), { ...(process.env.QA_CHROMIUM ? { executablePath: process.env.QA_CHROMIUM } : { channel: 'chromium' }), headless: false, args: withExtension ? [`--disable-extensions-except=${path.join(dir, 'ext')}`, `--load-extension=${path.join(dir, 'ext')}`, '--no-sandbox', '--headless=new'] : ['--no-sandbox', '--headless=new'] });
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.locator('input[type="email"]').fill(`${name}@example.com`);
  for (const i of await page.locator('input[autocomplete="new-password"]').all()) await i.fill('Str0ng-pass!');
  await page.locator('button[type="submit"]').click(); await pause(1500);
  await page.goto(`${base}/#/signins`); await pause(1500);
  return { ctx, page };
};
const card = (page, title) => page.locator('section, article, .card').filter({ has: page.getByRole('heading', { name: title }) }).last();
const badge = async (page, title) => (await card(page, title).locator('.badge').first().innerText()).trim();
const state = (page) => page.evaluate(() => fetch('/api/state').then((r) => r.json()));
const platformOf = async (page, key) => (await state(page)).platforms.find((p) => p.key === key);
const ticket = (page, url) => page.evaluate((u) => fetch('/api/onboarding/ticket', { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify({ url: u }) }).then(async (r) => ({ status: r.status, ...(await r.json()) })), url);
const signInAt = async (ctx, origin, sid) => { const p = await ctx.newPage(); await p.goto(`${origin}/do?u=${sid}`); await p.close(); };
const waitFor = async (fn, ms = 40_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await pause(1000); } return false; };
const connectVia = async (p, key, label, origin, sid) => {
  await p.page.getByPlaceholder(`Paste the address of ${label}`).fill(`${origin}/`);
  const opened = p.ctx.waitForEvent('page', { timeout: 30_000 }).catch(() => null);
  await p.page.getByRole('button', { name: `Connect ${label}` }).click();
  const tab = await opened;
  ok(`${label}: not signed in yet, so the login tab opens and nothing shows connected`, !!tab && !(await platformOf(p.page, key)).connected);
  await tab.goto(`${origin}/do?u=${sid}`);
  ok(`${label}: connects by itself after sign-in`, await waitFor(async () => (await platformOf(p.page, key)).connected));
};

try {
  console.log('--- Round 1: before the ticket link');
  const nobody = await person('noext', false);
  await nobody.page.getByRole('button', { name: 'Connect OpusMaker' }).click();
  ok('without the extension, install steps are shown', await waitFor(async () => (await nobody.page.getByRole('link', { name: 'Download TaskFixer Connect' }).count()) > 0, 10_000));
  ok('ticket link box is not offered before OpusMarker is connected', (await nobody.page.getByPlaceholder('https://…').count()) === 0);
  await nobody.ctx.close();
  const alice = await person('alice');
  await connectVia(alice, 'opusmaker', 'OpusMaker', opus.origin, 'alice-1');
  await alice.page.reload(); await pause(1500);
  ok('ticket link box appears after OpusMarker connects', (await alice.page.getByPlaceholder('https://…').count()) === 1);
  ok('a forged connect code is refused', (await fetch(`${base}/api/connect/upload`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: '{"code":"nope","state":{}}' })).status === 400);
  ok('another website cannot call the connect address', (await fetch(`${base}/api/connect/info`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json', 'x-taskfixer': '1' }, body: '{}' })).status === 403);

  console.log('--- Round 2: after the ticket link');
  ok('a link from another site is refused', (await ticket(alice.page, 'https://example.com/t/1')).status === 400);
  ok('a ticket that redirects elsewhere is refused', (await ticket(alice.page, `${opus.origin}/tickets/gone`)).status === 400);
  ok('a missing ticket is refused', (await ticket(alice.page, `${opus.origin}/tickets/nothing`)).status === 400);
  await alice.page.getByPlaceholder('https://…').fill(`${opus.origin}/tickets/alice-7`);
  await alice.page.getByRole('button', { name: 'Check and save' }).click();
  ok('a real ticket link is opened and saved', await waitFor(async () => (await state(alice.page)).settings.ticketLink?.url.endsWith('/tickets/alice-7'), 20_000));
  await connectVia(alice, 'asana', 'Asana', asana.origin, 'alice-2');
  await alice.page.reload(); await pause(1500);
  ok('Ready message shows once all three steps pass', (await alice.page.getByText('Ready.').count()) === 1);
  await alice.page.screenshot({ path: path.join(dir, 'ready.png'), fullPage: true });

  await stop();
  for (const f of fs.readdirSync(path.join(config.dataDir, 'users'), { recursive: true })) if (/platform-\w+$/.test(f)) fs.rmSync(path.join(config.dataDir, 'users', f), { recursive: true, force: true });
  await start();
  await alice.page.reload(); await pause(1500);
  await alice.page.evaluate(() => fetch('/api/platforms/opusmaker/check', { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: '{}' })); await pause(3000);
  await alice.page.evaluate(() => fetch('/api/platforms/asana/check', { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: '{}' })); await pause(3000);
  const after = await state(alice.page);
  ok('after a restart with the server browser wiped, both stay connected', after.platforms.filter((p) => p.connected).length === 2 && !!after.settings.ticketLink);
  ok('ticket still opens after restart', (await ticket(alice.page, `${opus.origin}/tickets/alice-7`)).status === 200);

  dead.add('OpusSite:alice-1');
  for (const p of await alice.ctx.pages()) if (p !== alice.page) await p.close();
  await alice.ctx.clearCookies({ domain: '127.0.0.1' });
  await alice.page.evaluate(() => fetch('/api/platforms/opusmaker/check', { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: '{}' })); await pause(2000);
  ok('a really ended session shows Session Expired', (await platformOf(alice.page, 'opusmaker')).status === 'expired');
  ok('and Asana is not affected', (await platformOf(alice.page, 'asana')).connected);
  await signInAt(alice.ctx, opus.origin, 'alice-3');
  await alice.page.reload();
  ok('signing in again reconnects without any click', await waitFor(async () => (await platformOf(alice.page, 'opusmaker')).connected));

  console.log('--- Round 3: a second, separate user');
  const bob = await person('bob');
  const empty = await state(bob.page);
  ok('a new user sees no connection and no ticket of anyone else', empty.platforms.every((p) => !p.connected) && !empty.settings.ticketLink);
  await connectVia(bob, 'opusmaker', 'OpusMaker', opus.origin, 'bob-1');
  ok("the second user cannot open the first user's ticket", (await ticket(bob.page, `${opus.origin}/tickets/alice-7`)).status === 400);
  await bob.page.evaluate(() => fetch('/api/platforms/opusmaker/disconnect', { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: '{"approved":true}' })); await pause(1500);
  ok('one user logging out leaves the other connected', !(await platformOf(bob.page, 'opusmaker')).connected && (await platformOf(alice.page, 'opusmaker')).connected);
  ok('no page errors', errors.length === 0);
  await bob.ctx.close(); await alice.ctx.close();
} catch (e) { console.log('STOPPED:', e.message.split('\n').slice(0, 6).join('\n')); fails += 1; }
console.log('failures:', fails);
await stop(); opus.server.closeAllConnections(); opus.server.close(); asana.server.closeAllConnections(); asana.server.close(); process.exit(fails ? 1 : 0);
