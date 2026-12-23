// Today's tickets: read from OpusMaker's pages for the person's own day, grouped by project, fixed only with a folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';
import { createBrowser } from '../server/browser/capture.js';
import { dayKey, readOpusToday, shownDay } from '../server/platforms/today.js';

const zone = 'Asia/Kolkata';
const written = (date) => date.toLocaleDateString('en-US', { timeZone: zone, month: 'short', day: 'numeric' });
const long = (date) => `${date.toLocaleDateString('en-US', { timeZone: zone, month: 'short', day: 'numeric', year: 'numeric' })} 4:21 PM`;

test('dates as platforms write them', () => {
  assert.equal(shownDay('Dec 15, 2026 4:21 PM', '2026-12-23'), '2026-12-15');
  assert.equal(shownDay('Dec 15', '2026-12-23'), '2026-12-15');
  assert.equal(shownDay('23 December 2026', '2026-12-23'), '2026-12-23');
  assert.equal(shownDay('2026-12-23T10:00:00Z', '2026-12-23'), '2026-12-23');
  assert.equal(shownDay('yesterday', '2026-12-23'), '');
  assert.equal(dayKey(new Date('2026-12-22T20:00:00Z'), zone), '2026-12-23');
});

test('only today’s tickets, project by project; Start Fix needs a folder', { timeout: 120_000 }, async (t) => {
  const now = new Date();
  const old = new Date(now - 8 * 86_400_000);
  const tickets = [
    { id: 't1', title: '#950 New today', project: 'Alpha', updated: now, created: now },
    { id: 't2', title: '#900 Old but edited today', project: 'Beta', updated: now, created: old },
    { id: 't3', title: '#899 Old', project: 'Beta', updated: old, created: old },
  ];
  let signedOut = false;
  const site = http.createServer((req, res) => {
    if (!/^\/(projects|tasks)/.test(req.url)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    let body = '';
    if (signedOut) body = '<input type="password">';
    else if (req.url === '/projects') body = '<h3 class="p__cardName__x">Alpha</h3><h3 class="p__cardName__x">Beta</h3><h3 class="p__cardName__x">Gamma</h3>';
    else if (req.url === '/tasks') body = `<table>${tickets.map((k) => `<tr><td><a href="/projects/x">${k.project}</a><a href="/tasks/${k.id}"><span class="a__table-task-title__z">${k.title}</span><span>Please fix it</span></a></td><td>${written(k.updated)}</td></tr>`).join('')}</table>`;
    else body = `<div>Created by Someone</div><div>${long(tickets.find((k) => req.url.endsWith(k.id)).created)}</div>`;
    // Filled in by script a moment later, as the real site does.
    res.end(`<main id="m"></main><script>setTimeout(()=>{document.getElementById('m').innerHTML=${JSON.stringify(body).replace(/</g, '\\u003c')}},300)</script>`);
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${site.address().port}`;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-today-'));
  const config = { dataDir: path.join(dir, 's'), projectsDir: path.join(dir, 'p'), backupDir: path.join(dir, 'b'), port: 0, aiModel: 'x', vscodePath: '', allowedOrigins: [], trustProxyHops: 1 };
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(path.join(config.dataDir, 'settings.json'), JSON.stringify({ claudeConnected: true, platforms: { opusmaker: { connected: true } } }));
  const folder = path.join(dir, 'site-code');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'index.html'), '<h1>Hi</h1>');
  const tracker = createBrowser(path.join(dir, 't'));
  const { app, close } = createApp(config, {
    provider: { name: 't', status: async () => ({ installed: true, signedIn: true }), complete: async () => '{}' },
    signInBrowser: async () => {},
    todayReaders: { opusmaker: (options) => readOpusToday(tracker, { ...options, origin, wait: 5000 }) },
  });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.close(); server.closeAllConnections(); site.close(); site.closeAllConnections(); await tracker.close(); await close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = async (method, url, body) => {
    const res = await fetch(`${base}${url}`, { method, headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const today = async () => {
    for (let i = 0; i < 100; i += 1) {
      const { json } = await call('GET', `/api/today?tz=${zone}`);
      if (!json.loading && json.fetchedAt) return json;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error('not fetched');
  };

  // Fetched by itself, only because the page was opened.
  const data = await today();
  assert.deepEqual(data.errors, []);
  assert.deepEqual(data.projects.map((p) => [p.name, p.tickets.map((x) => x.title)]), [['Alpha', ['#950 New today']], ['Beta', []], ['Gamma', []]]);

  assert.equal((await call('POST', '/api/today/fix', { approved: true, project: 'Alpha' })).status, 400, 'no folder, no fix');
  const added = await call('POST', '/api/projects', { folder, name: 'Alpha code', aiConsent: true });
  assert.equal(added.status, 200, JSON.stringify(added.json));
  assert.equal((await call('POST', '/api/today/folder', { project: 'Alpha', projectId: added.json.id })).status, 200);
  assert.equal((await today()).projects[0].folder.name, 'Alpha code');

  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: zone });
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(base);
  await page.getByText('NO TICKET TODAY').first().waitFor();
  assert.equal(await page.getByText('NO TICKET TODAY').count(), 2);
  assert.deepEqual(await page.getByRole('button', { name: 'Start Fix' }).evaluateAll((list) => list.map((b) => b.disabled)), [false, true, true]);
  await page.screenshot({ path: '/tmp/today.png', fullPage: true });
  await browser.close();
  assert.deepEqual(problems, []);

  assert.equal((await call('POST', '/api/today/fix', { approved: true, project: 'Alpha' })).json.started, 1);
  assert.equal((await call('POST', '/api/today/fix', { approved: true, project: 'Alpha' })).json.started, 0, 'not started twice');
  assert.ok((await today()).projects[0].tickets[0].task.id);

  // Sign-in ended: said plainly, and nothing old is invented.
  signedOut = true;
  await call('POST', '/api/today/refresh', { tz: zone });
  await new Promise((r) => setTimeout(r, 300));
  const after = await today();
  assert.match(after.errors[0], /sign-in has ended/);
  assert.equal(after.connected, false);
});
