// Online, "Log in" opens a new tab holding only that platform's login page; it closes once signed in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';

const CHROME = process.env.TASKFIXER_CHROMIUM || '/usr/bin/google-chrome';

test('log in opens a new tab with only the login page', { timeout: 120_000 }, async (t) => {
  const site = http.createServer((req, res) => {
    const signedIn = /sid=1/.test(req.headers.cookie || '');
    if (req.url === '/api/session') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(signedIn ? { user: {}, session: {} } : null)); return; }
    if (req.url === '/in') { res.writeHead(302, { 'set-cookie': 'sid=1; Path=/; Max-Age=3600', location: '/' }); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(signedIn ? '<h1>Your tickets</h1>' : '<a href="/in" style="position:fixed;inset:0;font-size:80px">Sign in</a>');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-tab-'));
  const prev = process.env.HOST;
  process.env.HOST = '0.0.0.0';
  const config = { dataDir: path.join(dir, 'state'), projectsDir: path.join(dir, 'projects'), backupDir: path.join(dir, 'backups'), port: 0, aiModel: 'x', vscodePath: '', allowedOrigins: [], trustProxyHops: 1 };
  const { app, close } = createApp(config, { provider: { name: 't', status: async () => ({ installed: true, signedIn: true }) }, connectSites: { opusmaker: { origin, login: `${origin}/login`, session: '/api/session' } } });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); await close(); site.closeAllConnections(); site.close(); process.env.HOST = prev; if (prev === undefined) delete process.env.HOST; });

  const base = `http://127.0.0.1:${server.address().port}`;
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(base);
  await page.evaluate(async () => { await fetch('/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify({ email: 'kim@example.com', password: 'Str0ng-pass!' }) }); });
  await page.goto(`${base}/#/signins`);
  await page.reload();
  const card = page.locator('section.card', { has: page.getByRole('heading', { name: /\d\. OpusMaker$/ }) });
  await card.getByLabel('OpusMaker address').fill(`${origin}/`);
  const [tab] = await Promise.all([context.waitForEvent('page'), card.getByRole('button', { name: 'Log in to OpusMaker' }).click()]);
  await tab.getByRole('heading', { name: 'OpusMaker login' }).waitFor();
  const picture = tab.getByAltText('The website');
  await picture.waitFor({ timeout: 60_000 });
  assert.equal(await tab.locator('.layout__nav').count(), 0, 'no tool menus in the login tab');
  assert.equal(await tab.getByLabel('Website address').count(), 0);
  assert.equal(await page.locator('.browser').count(), 0, 'the login page is not inside the tool');
  await tab.waitForTimeout(1000);
  const closed = tab.waitForEvent('close', { timeout: 60_000 });
  await picture.click({ position: { x: 200, y: 100 } });
  await closed;
  await card.getByRole('button', { name: 'Log out of OpusMaker' }).waitFor({ timeout: 30_000 });
});
