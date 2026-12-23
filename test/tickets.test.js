// The three platforms in a real browser: login, Use Another Account, and a ticket link fixed with one click.
// Claude, the platforms, VS Code and the folder window are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';

const serve = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
});
const NAMES = { opusmaker: 'OpusMaker', asana: 'Asana', ddticket: 'DD Ticket' };
const CSS = '.task-card {\n  width: 900px;\n}\n';

test('three platforms: login, use another account, ticket link to finished fix, folders', { timeout: 420_000 }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-tickets-'));
  const project = path.join(base, 'demo-site');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'index.html'), '<!doctype html><title>Demo</title><link rel="icon" href="data:,"><link rel="stylesheet" href="style.css"><div class="task-card">Card</div>');
  fs.writeFileSync(path.join(project, 'style.css'), CSS);
  const site = await serve((req, res) => {
    const name = req.url === '/' ? 'index.html' : req.url.slice(1);
    if (!['index.html', 'style.css'].includes(name)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': name.endsWith('.css') ? 'text/css' : 'text/html', 'cache-control': 'no-store' });
    return res.end(fs.readFileSync(path.join(project, name)));
  });

  // Stand-in platforms, each with its own login page and session cookie. The ticket shows who is signed in.
  const platforms = {};
  const received = [];
  // Three different pictures of a usual screenshot size.
  const maker = await chromium.launch({ executablePath: process.env.TASKFIXER_CHROMIUM });
  const pictures = [];
  for (const colour of ['#c0362c', '#157347', '#3b5bdb']) {
    const p = await maker.newPage({ viewport: { width: 320, height: 200 } });
    await p.setContent(`<body style="margin:0;background:${colour}">`);
    pictures.push(await p.screenshot());
    await p.close();
  }
  await maker.close();
  for (const [key, name] of Object.entries(NAMES)) {
    platforms[key] = await serve((req, res) => {
      received.push(`${req.method} ${req.url}`);
      if (req.url === '/shot.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(pictures[2]); }
      const login = req.url.match(/^\/session\/(\w+)/);
      if (login) return res.writeHead(302, { 'set-cookie': `user_${key}=${login[1]}; Path=/; Max-Age=3600`, location: '/boards' }).end();
      const user = req.headers.cookie?.match(new RegExp(`user_${key}=(\\w+)`))?.[1];
      if (!user && req.url !== '/login') return res.writeHead(302, { location: '/login' }).end();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (!user) return res.end('<title>Login</title><link rel="icon" href="data:,"><a href="/session/first">first</a> <a href="/session/second">second</a>');
      const picture = (w, h, colour) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${colour}"/></svg>`;
      if (req.url === '/viewer.html') return res.end('<meta property="og:image" content="/shot.png"><title>Screenshot</title>');
      if (req.url === '/boards') return res.end(`<title>Board</title><link rel="icon" href="data:,"><h1>Signed in as ${user}</h1>`);
      return res.end(`<title>${name} ticket 42</title><link rel="icon" href="data:,"><h1>Client feedback</h1><p>Signed in as ${user}.</p><p>${name} client says: the card is too wide on phones.</p>`
        + `<img alt="pasted" src="data:image/png;base64,${pictures[0].toString('base64')}">`
        + `<img id="blob" alt="from clipboard">`
        + `<script>const b=Uint8Array.from(atob("${pictures[1].toString('base64')}"),c=>c.charCodeAt(0));document.getElementById('blob').src=URL.createObjectURL(new Blob([b],{type:'image/png'}))</script>`
        + `<a href="/viewer.html">screenshot.png</a> <a href="/missing.png">broken.png</a>`);
    });
  }

  const prompts = [];
  const seen = [];
  const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpl9wAAAABJRU5ErkJggg==';
  const provider = {
    name: 'test AI',
    status: async () => ({ installed: true, signedIn: true, email: 'person@example.com' }),
    async complete({ prompt, images = [] }) {
      prompts.push(prompt);
      seen.push(images.map((i) => i.label));
      if (prompt.startsWith("Copy the client's request")) {
        const said = prompt.match(/[A-Za-z ]+ client says: [^\n<]+/)?.[0];
        return JSON.stringify({ title: prompt.match(/(OpusMaker|Asana|DD Ticket) ticket 42/)?.[0] || 'Ticket 42', request: said });
      }
      images.forEach((i) => assert.ok(fs.existsSync(i.file), i.file));
      if (prompt.startsWith('Step 1')) return JSON.stringify({ title: prompt.match(/(OpusMaker|Asana|DD Ticket) ticket 42/)?.[0], request: prompt.match(/[A-Za-z ]+ client says: [^\n<]+/)?.[0], requirements: ['Card fits on phones'], filesToRead: ['style.css'] });
      if (prompt.startsWith('Step 2')) {
        return JSON.stringify({
          headline: 'The card shrinks to fit.', finding: { category: 'design', verdict: 'verified', problem: 'Too wide.' },
          changes: [{ path: 'style.css', action: 'modify', reason: 'let it shrink', edits: [{ find: 'width: 900px;', replace: 'max-width: 900px;' }] }],
        });
      }
      return JSON.stringify({ met: ['Card fits on phones'], notMet: [], regressions: [] });
    },
  };

  let account = 'first';
  let waiting = false;
  const windows = [];
  const opened = [];
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(base, 'data') }), reloadDelayMs: 100 };
  const { app, close, settings } = createApp(config, {
    provider,
    pickFolder: async () => project,
    openEditor: async (folder) => opened.push(folder),
    signInBrowser: {
      executablePath: process.env.TASKFIXER_CHROMIUM,
      // Plays the person: signs in with `account` on the real login page, then closes the window.
      open: async ({ dir, url, signal }) => {
        const own = await chromium.launchPersistentContext(dir, { executablePath: process.env.TASKFIXER_CHROMIUM, args: ['--restore-last-session'], ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic'] });
        const tab = await own.newPage();
        await tab.goto(url);
        windows.push({ profile: path.basename(dir), askedToSignIn: (await tab.title()) === 'Login' });
        if ((await tab.title()) === 'Login') await tab.getByText(account).click();
        await tab.getByText('Signed in as').waitFor();
        // A window left open stays until the tool asks it to close.
        if (waiting) await new Promise((r) => signal.addEventListener('abort', r, { once: true }));
        await own.close();
      },
    },
  });
  settings.update({ claudeConnected: true });
  const ui = await serve(app);
  const browser = await chromium.launch({ executablePath: process.env.TASKFIXER_CHROMIUM });
  t.after(async () => {
    await browser.close();
    await close();
    [site, ui, ...Object.values(platforms)].forEach((s) => { s.server.closeAllConnections(); s.server.close(); });
  });

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  const shots = process.env.UI_SHOTS;
  const snap = async (name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const card = (name) => page.locator('section.card', { has: page.getByRole('heading', { name: new RegExp(`\\d\\. ${name}$`) }) });

  // Folder workflow: unchanged.
  await page.goto(`${ui.url}/#/projects`);
  await button('Add Folder').click();
  await page.getByLabel('Website address', { exact: false }).first().fill(site.url);
  await page.getByText('I allow task text').click();
  await button('Save project').click();
  await button('Show files').waitFor();
  assert.deepEqual(opened, [fs.realpathSync(project)], 'adding a folder opens it');
  await button('Open in VS Code').click();
  await page.waitForTimeout(500);
  assert.equal(opened.length, 2);

  // Login for each of the three.
  await page.goto(`${ui.url}/#/signins`);
  for (const [key, name] of Object.entries(NAMES)) {
    await card(name).getByLabel(`${name} address`).fill(platforms[key].url);
    await card(name).getByRole('button', { name: `Log in to ${name}` }).click();
    await card(name).getByRole('button', { name: `Log out of ${name}` }).waitFor();
    assert.equal(await card(name).getByRole('button', { name: 'Use Another Account' }).count(), 1);
  }
  assert.deepEqual(windows.map((w) => w.profile), ['platform-opusmaker', 'platform-asana', 'platform-ddticket']);
  await snap('t1-signins');

  // Use Another Account: only that platform forgets its sign-in.
  for (const [key, name] of Object.entries(NAMES)) {
    account = 'second';
    windows.length = 0;
    await card(name).getByRole('button', { name: 'Use Another Account' }).click();
    await card(name).getByRole('button', { name: `Log out of ${name}` }).waitFor();
    for (let i = 0; i < 100 && !windows.length; i += 1) await page.waitForTimeout(200);
    await card(name).getByRole('button', { name: `Log out of ${name}` }).waitFor({ timeout: 60_000 });
    assert.deepEqual(windows, [{ profile: `platform-${key}`, askedToSignIn: true }]);
  }

  // A ticket link, with one click, for each platform.
  for (const [key, name] of Object.entries(NAMES)) {
    prompts.length = 0;
    await page.goto(`${ui.url}/#/dashboard`);
    // Only the link is given; the platform is recognised from it.
    await page.getByLabel('Ticket link').fill(`${platforms[key].url}/tickets/42`);
    assert.equal(await page.getByRole('radio', { name, exact: true }).getAttribute('aria-checked'), 'true');
    assert.equal(await page.getByLabel('Client ticket').inputValue(), '');
    await button('Copy request only').click();
    await page.getByText('Copied from your link.').waitFor({ timeout: 60_000 });
    assert.equal(await page.getByLabel('Client ticket').inputValue(), `${name} client says: the card is too wide on phones.`);
    // A new link empties the copied request; one click then copies it again and starts the work.
    await page.getByLabel('Ticket link').fill('');
    assert.equal(await page.getByLabel('Client ticket').inputValue(), '');
    await page.getByLabel('Ticket link').fill(`${platforms[key].url}/tickets/42`);
    prompts.length = 0;
    await snap(`t2-ticket-${key}`);
    seen.length = 0;
    await button('Start Fixes Now').click();
    await page.getByRole('button', { name: 'I Have Pushed the Changes – Start Verification' }).waitFor({ timeout: 120_000 });
    // Both pasted pictures and the linked one reached Claude; the dead link is reported.
    assert.equal(seen[0].filter((l) => l.startsWith('screenshot ')).length, 3, seen[0].join());
    await page.getByText('Screenshots read (3)').waitFor();
    assert.match(await page.locator('.notice--warn', { hasText: 'Could not be read' }).innerText(), /missing\.png: the site answered HTTP|missing\.png: /);
    await snap(`t2b-ready-${key}`);
    await button('I Have Pushed the Changes – Start Verification').click();
    await page.getByRole('heading', { name: 'Fixes Completed', exact: true }).waitFor({ timeout: 120_000 });
    assert.ok(prompts[0].startsWith('Step 1'), 'one call reads and understands the ticket');
    assert.match(prompts[0], /Signed in as second/, 'read with the new account');
    assert.match(prompts[1], /the card is too wide on phones/, 'the work used the ticket');
    assert.match(fs.readFileSync(path.join(project, 'style.css'), 'utf8'), /max-width: 900px/);
    await page.getByText('Client feedback read from the ticket link').click();
    await page.getByRole('heading', { name: `Update ${name}` }).waitFor();
    await snap(`t3-done-${key}`);
    await button('Undo changes').click();
    await page.locator('.workspace__head .status--reverted').waitFor();
    assert.equal(fs.readFileSync(path.join(project, 'style.css'), 'utf8'), CSS);
  }

  // Read-only: the platforms were only ever asked for pages.
  assert.ok(received.length > 0 && received.every((r) => r.startsWith('GET ')), received.join('\n'));

  // Logging out of one leaves the others; a signed-out ticket link stops without changing anything.
  await page.goto(`${ui.url}/#/signins`);
  await card('Asana').getByRole('button', { name: 'Log out of Asana' }).click();
  await card('Asana').getByRole('button', { name: 'Log in to Asana' }).waitFor();
  assert.equal(await card('OpusMaker').getByRole('button', { name: 'Log out of OpusMaker' }).count(), 1);
  assert.equal(await card('DD Ticket').getByRole('button', { name: 'Log out of DD Ticket' }).count(), 1);
  await page.goto(`${ui.url}/#/dashboard`);
  await page.getByLabel('Ticket link').fill(`${platforms.asana.url}/tickets/42`);
  await button('Start Fixes Now').click();
  await page.getByText('The ticket link asks you to sign in', { exact: false }).first().waitFor({ timeout: 60_000 });
  await button('Log in to Asana').waitFor();
  assert.equal(fs.readFileSync(path.join(project, 'style.css'), 'utf8'), CSS);
  await snap('t3b-signin-needed');

  // "I've signed in" closes the window the tool opened and shows the result at once.
  waiting = true;
  await button('Log in to Asana').click();
  await page.getByText('Authenticating', { exact: true }).waitFor();
  await snap('t3c-authenticating');
  await button('I’ve signed in, check now').click();
  await button('Log in to Asana').waitFor({ state: 'detached', timeout: 20_000 });
  await page.goto(`${ui.url}/#/signins`);
  await card('Asana').getByText('Connected', { exact: true }).first().waitFor();

  // Every screen works on a phone, with no trace of the old platform.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ['dashboard', 'projects', 'tasks', 'signins', 'settings', 'reports', 'chat', 'inspect']) {
    await page.goto(`${ui.url}/#/${route}`);
    await page.locator(route === 'dashboard' ? '.dashboard-hero' : '.page-title').waitFor();
    await page.waitForTimeout(500);
    assert.doesNotMatch(await page.locator('body').innerText(), /opusriver/i, route);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `/${route} overflows on a phone`);
    await snap(`t4-phone-${route || 'home'}`);
  }
  assert.deepEqual(errors.filter((e) => !/status of 400|Content Security Policy/.test(e)), []);
});
