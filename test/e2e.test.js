// The whole workflow, clicked through in a real browser. Only Claude, the ticket platform, prnt.sc and the folder window are stand-ins.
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
const CSS = '.task-card {\n  width: 900px;\n  padding: 8px;\n  background: #dbe4ff;\n}\n';
const SECRET = 'do-not-send-this-value';

test('connect, import from the tracker, approve, verify, share, complete, undo', { timeout: 300_000 }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-e2e-'));
  const project = path.join(base, 'demo-site');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'index.html'), '<!doctype html><title>Demo</title><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="style.css"><div class="task-card"><h1>Pricing card</h1><p>Starter plan</p></div>');
  fs.writeFileSync(path.join(project, 'style.css'), CSS);
  fs.writeFileSync(path.join(project, '.env'), `SECRET_KEY=${SECRET}\n`);

  const site = await serve((req, res) => {
    const name = req.url === '/' ? 'index.html' : req.url.slice(1);
    if (!['index.html', 'style.css'].includes(name)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': name.endsWith('.css') ? 'text/css' : 'text/html', 'cache-control': 'no-store' });
    return res.end(fs.readFileSync(path.join(project, name)));
  });
  const trackerRequests = [];
  // A stand-in tracker with its own login page and a session cookie, like a real one.
  const tracker = await serve((req, res) => {
    trackerRequests.push(req.method);
    if (req.url === '/session') return res.writeHead(302, { 'set-cookie': 'sid=1; Path=/; HttpOnly', location: '/boards' }).end();
    const signedIn = /sid=1/.test(req.headers.cookie || '');
    if (!signedIn && !req.url.startsWith('/login')) return res.writeHead(302, { location: '/login' }).end();
    res.writeHead(200, { 'content-type': 'text/html' });
    if (!signedIn) return res.end('<title>Login</title><link rel="icon" href="data:,"><input type="password"><a href="/session">Sign in</a>');
    return res.end(`<title>My tasks</title><link rel="icon" href="data:,"><h1>My tasks</h1><table><tr><td>OP-7</td><td>Pricing card overflows on mobile</td><td>2026-12-01</td><td>Open</td></tr></table><a href="${site.url}/">${site.url}/</a>`);
  });
  let claudeSignedIn = false;
  const claudeEmails = [];
  const prompts = [];
  let reviews = 0;
  const provider = {
    name: 'test AI',
    status: async () => ({ installed: true, signedIn: claudeSignedIn, email: claudeSignedIn ? 'person@example.com' : null }),
    signIn: async (email) => { claudeEmails.push(email); claudeSignedIn = true; },
    signOut: async () => { claudeSignedIn = false; },
    async complete({ prompt, images = [] }) {
      prompts.push(prompt);
      images.forEach((i) => assert.ok(fs.existsSync(i.file), i.file));
      if (prompt.startsWith('The text below')) return JSON.stringify({ tasks: [{ id: 'OP-7', title: 'Pricing card overflows on mobile', description: 'The pricing card is wider than a phone screen.', created: '2026-12-01', status: 'Open', websiteUrl: `${site.url}/` }] });
      if (prompt.startsWith('Step 1')) return JSON.stringify({ title: 'Pricing card overflows on mobile', requirements: ['Card fits on mobile'], types: ['responsive'], filesToRead: ['style.css', '.env', '../x'] });
      if (prompt.startsWith('Step 2')) {
        return JSON.stringify({
          headline: 'The card is fixed at 900px; it will shrink to fit the screen.',
          finding: { category: 'design', verdict: 'verified', evidence: 'The mobile screenshot scrolls sideways.', problem: 'Card is too wide on phones.', affectedSection: 'Pricing card', selector: '.task-card', cause: 'A fixed width of 900px.', cssOnly: true, plan: 'Use max-width.' },
          changes: [{ path: 'style.css', action: 'modify', reason: 'let the card shrink', edits: [{ find: 'width: 900px;', replace: 'max-width: 900px;' }] }],
        });
      }
      if (prompt.startsWith('You are the assistant for ONE ticket')) return JSON.stringify({ answer: 'I changed `style.css`: the card had a **fixed width**. ![x](https://evil.example/leak.png)', change: 'Round the corners' });
      if (prompt.startsWith('This ticket was already worked on')) return JSON.stringify({ headline: 'Rounded corners.', changes: [{ path: 'style.css', action: 'modify', reason: 'rounded corners', edits: [{ find: 'padding: 8px;', replace: 'padding: 8px;\n  border-radius: 6px;' }] }] });
      if (prompt.startsWith('You are helping')) return JSON.stringify({ answer: 'The card has a **fixed width**. ![x](https://evil.example/leak.png)' });
      reviews += 1;
      // The second check finds a point that pictures cannot show.
      return JSON.stringify({ met: ['Card fits on mobile'], notMet: [], regressions: [], unconfirmed: reviews === 2 ? ['The menu opens on click'] : [] });
    },
  };
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(base, 'data') }), reloadDelayMs: 100 };
  const created = createApp(config, { provider,
    pickFolder: async () => project,
    openEditor: async () => {},
    // Plays the person in the platform window: signs in on the same profile and closes it.
    signInBrowser: {
      executablePath: process.env.TASKFIXER_CHROMIUM,
      open: async ({ dir, url }) => {
        const own = await chromium.launchPersistentContext(dir, { executablePath: process.env.TASKFIXER_CHROMIUM, args: ['--restore-last-session'], ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic'] });
        const signInPage = await own.newPage();
        await signInPage.goto(url);
        await signInPage.getByText('Sign in').click();
        await signInPage.getByText('My tasks').first().waitFor();
        await own.close();
      },
    },
  });
  created.settings.update({ autonomous: false });
  const { app, close } = created;
  const ui = await serve(app);
  const browser = await chromium.launch({ executablePath: process.env.TASKFIXER_CHROMIUM });
  t.after(async () => {
    await browser.close();
    await close();
    [site, tracker, ui].forEach((s) => { s.server.closeAllConnections(); s.server.close(); });
  });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await context.route('https://prnt.sc/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>prnt.sc stand-in</title>' }));
  const page = await context.newPage();
  const errors = [];
  const outside = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('request', (r) => !/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url()) && outside.push(r.url()));
  page.on('dialog', (d) => d.accept());
  const shots = process.env.UI_SHOTS;
  const snap = async (name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const call = async (route, body, headers = { 'x-taskfixer': '1' }) => {
    const res = await fetch(`${ui.url}/api${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) } : {});
    return { status: res.status, data: await res.json() };
  };

  // It opens straight on the dashboard, with no login.
  await page.goto(`${ui.url}/#/dashboard`);
  await page.getByRole('heading', { name: 'Turn feedback into fixes.' }).waitFor();
  await snap('00-start');
  assert.equal(await page.getByRole('button', { name: 'Log out' }).count(), 0);
  await page.goto(`${ui.url}/#/signins`);
  await page.getByRole('heading', { name: 'Sign-ins' }).waitFor();

  // Nothing is connected until you press the button.
  let state = (await call('/state')).data;
  assert.equal(state.claude.connected, false);
  assert.deepEqual(state.platforms.map((p) => [p.name, p.connected]), [['OpusMaker', false], ['Asana', false], ['DD Ticket', false]]);
  assert.equal(claudeEmails.length, 0);
  await snap('02-signins');
  await page.getByLabel('Which Google account', { exact: false }).fill('work@example.com');
  await page.getByRole('main').getByRole('button', { name: 'Connect Claude' }).click();
  await button('Use this account').click();
  await page.getByText('Claude connected · person@example.com').waitFor();
  assert.deepEqual(claudeEmails, ['work@example.com']);
  await call('/platforms/opusmaker/address', { url: tracker.url });
  await page.reload();
  await button('Log in to OpusMaker').click();
  await button('Log out of OpusMaker').waitFor();
  await snap('03-all-connected');
  await page.goto(`${ui.url}/#/dashboard`);
  await page.getByText('Get started').waitFor();
  assert.equal((await call('/pick-folder', {}, {})).status, 403, 'another website cannot call the app');

  // Add the folder without typing a path.
  await page.goto(`${ui.url}/#/projects`);
  await button('Add Folder').click();
  await page.getByLabel('Website address', { exact: false }).first().fill(site.url);
  await page.getByText('I allow task text').click();
  await button('Save project').click();
  await button('Show files').click();
  await page.getByRole('button', { name: 'style.css' }).click();
  await page.getByText('width: 900px;').waitFor();
  await button('Close').click();
  assert.equal(await page.getByRole('button', { name: '.env' }).count(), 0);

  // The saved sign-in reads the task list.
  await page.goto(`${ui.url}/#/tasks`);
  assert.equal(await page.getByLabel('OpusMaker address').inputValue(), `${tracker.url}/`);
  await button('Read tasks').click();
  await page.getByText('Found 1 task(s)').waitFor();
  assert.equal(await page.locator('.browser').count(), 0, 'no website is shown inside the app here');
  await snap('02-tasks-found');
  await button('Import selected').click();
  await page.getByText('(already imported)').waitFor();
  await button('Read tasks').click();
  await page.getByText('(already imported)').waitFor();
  const [task] = (await call('/tasks')).data;
  assert.equal((await call('/tasks')).data.length, 1);

  // Analysis only reads.
  await page.goto(`${ui.url}/#/tasks/${task.id}`);
  await button('Analyze Task').click();
  await page.getByText('Waiting for Approval').first().waitFor();
  assert.equal(fs.readFileSync(path.join(project, 'style.css'), 'utf8'), CSS, 'analysis must not write');
  assert.ok(!prompts.join('').includes(SECRET));
  await page.getByText('A fixed width of 900px.').waitFor();
  await button('Inspect Website').click();
  await page.locator('.browser__screen img').waitFor();
  await page.waitForTimeout(1000);
  await snap('03-analysis');
  assert.equal((await call(`/tasks/${task.id}/approve`, {})).status, 400, 'approval flag required');
  await button('View Proposed Fix').click();
  await page.getByText('max-width: 900px;').waitFor();
  await snap('04-proposed-fix');
  await button('Reject Changes').click();
  await page.getByText('No proposed fix yet.').waitFor();
  assert.equal(fs.readFileSync(path.join(project, 'style.css'), 'utf8'), CSS);

  await button('Analyze Task').click();
  await page.getByText('Waiting for Approval').first().waitFor();
  await button('View Proposed Fix').click();
  await button('Approve Changes').click();
  await page.getByRole('button', { name: 'I Have Pushed the Changes – Start Verification' }).waitFor({ timeout: 90_000 });
  assert.match(fs.readFileSync(path.join(project, 'style.css'), 'utf8'), /max-width: 900px/);
  assert.equal(reviews, 0, 'nothing is verified before you say it is pushed');
  assert.equal((await call(`/tasks/${task.id}/complete`, { approved: true })).status, 400);
  await snap('04b-ready-for-push');
  await button('I Have Pushed the Changes – Start Verification').click();
  await page.locator('.workspace__head .status--completed').waitFor({ timeout: 90_000 });
  assert.equal(await page.locator('.compare__section').count(), 2, 'affected section before and after');
  // Verifying again with an open point asks you to check it.
  await button('Run verification again').click();
  await page.locator('.workspace__head .status--verification_passed').waitFor({ timeout: 90_000 });
  await page.getByText('The menu opens on click').first().waitFor();

  // Sharing: the picture is saved for you and prnt.sc opens. Nothing is uploaded by the tool.
  assert.equal((await call(`/tasks/${task.id}/screenshot`, { file: '../x' })).status, 400);
  const opened = context.waitForEvent('page');
  await button('Share on prnt.sc').first().click();
  const lightshot = await opened;
  assert.equal(lightshot.url(), 'https://prnt.sc/');
  await lightshot.close();
  await page.getByText('Drag that picture onto the prnt.sc page', { exact: false }).waitFor();
  assert.equal(fs.readdirSync(path.join(base, 'data', 'backups', 'Screenshots')).length, 1);
  const copies = fs.readdirSync(path.join(base, 'data', 'originals'), { recursive: true }).map(String);
  assert.ok(copies.some((f) => f.endsWith('style.css')), 'the original was kept');
  assert.ok(!copies.some((f) => f.endsWith('.env') || f.endsWith('index.html')), 'only the changed file is kept, not the whole folder');
  await page.getByLabel('Lightshot link').fill('https://gyazo.com/abc');
  await button('Add link').click();
  await page.getByText('Paste a Lightshot link', { exact: false }).waitFor();
  await page.getByLabel('Lightshot link').fill('https://prnt.sc/AbC123');
  await button('Add link').click();
  await page.getByRole('link', { name: 'https://prnt.sc/AbC123' }).waitFor();
  await button('Approve OpusMaker Update').click();
  await button('I posted it').click();
  await page.getByText('You confirmed this on').waitFor();
  await button('Mark Completed').click();
  await page.locator('.workspace__head .status--completed').waitFor();
  assert.ok(trackerRequests.every((m) => m === 'GET'), 'the tool never writes to the tracker');
  await snap('05-completed');
  await button('View Report').click();
  await page.getByRole('dialog').getByText('Platform: OpusMaker').waitFor();
  await snap('06-report');
  await button('Close').click();

  await button('Ticket chat').click();
  await page.getByLabel('Message about this ticket').fill('What did you change and why?');
  await button('Send').click();
  await page.locator('.chat strong', { hasText: 'fixed width' }).waitFor();
  assert.match(prompts.at(-1), /Pricing card overflows[\s\S]*max-width: 900px/, 'the chat knows this ticket’s history and changes');
  await button('Apply this change').click();
  await page.getByRole('button', { name: 'I Have Pushed the Changes – Start Verification' }).waitFor({ timeout: 90_000 });
  assert.match(fs.readFileSync(path.join(project, 'style.css'), 'utf8'), /max-width: 900px[\s\S]*border-radius: 6px/, 'continued from the earlier work');
  await snap('05b-followup');

  for (const [route, text, name] of [['dashboard', 'Completed Tasks', '07-dashboard'], ['projects', 'Add a project', '08-projects'], ['chat', 'Ask Claude', '09-chat'], ['inspect', 'Ask about this page', '10-inspect'], ['reports', 'View Report', '11-reports'], ['settings', 'Screenshot links', '12-settings']]) {
    await page.goto(`${ui.url}/#/${route}`);
    await page.getByText(text).first().waitFor();
    await page.waitForTimeout(500);
    await snap(name);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ['dashboard', 'projects', 'tasks', `tasks/${task.id}`, 'inspect', 'settings']) {
    await page.goto(`${ui.url}/#/${route}`);
    await page.locator(route === 'dashboard' ? '.dashboard-hero' : '.page-title').waitFor();
    await page.waitForTimeout(800);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `/${route} overflows on a phone`);
  }
  await page.goto(`${ui.url}/#/tasks/${task.id}`);
  await page.locator('.page-title').waitFor();
  await snap('13-mobile');
  await button('Undo changes').click();
  await page.locator('.workspace__head .status--reverted').waitFor();
  assert.equal(fs.readFileSync(path.join(project, 'style.css'), 'utf8'), CSS);

  await button('Disconnect').click();
  await page.getByRole('button', { name: /^Connect Claude/ }).first().waitFor();
  assert.match((await call('/chat', { messages: [] })).data.error, /connect Claude/i);

  assert.deepEqual(outside, [], 'the app page contacts nothing else');
  assert.deepEqual(errors.filter((e) => !/status of 400|Content Security Policy/.test(e)), []);
});
