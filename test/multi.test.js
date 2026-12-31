// Several tickets at once: parallel runs, same-file conflicts, memory, per-ticket chat, reports, waiting line, restart.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { checkModel, limit, MODEL } from '../server/ai/provider.js';

const serve = (handler) => new Promise((r) => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => r({ server: s, url: `http://127.0.0.1:${s.address().port}` })); });
const CSS = '.card {\n  width: 900px;\n  padding: 8px;\n  color: black;\n  margin: 0;\n  gap: 4px;\n}\n';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('only Sonnet 5.5 is accepted, and requests wait their turn', async () => {
  assert.doesNotThrow(() => checkModel({ [MODEL]: { outputTokens: 500 }, 'claude-haiku-5-5': { outputTokens: 20 } }));
  assert.throws(() => checkModel({ 'claude-sonnet-4-6': { outputTokens: 500 } }), /Sonnet 5.5 was not used/);
  const slot = limit(2);
  let now = 0;
  let most = 0;
  await Promise.all([1, 2, 3, 4, 5].map(() => slot(async () => { now += 1; most = Math.max(most, now); await sleep(20); now -= 1; })));
  assert.equal(most, 2);
});

test('many tickets: parallel, no overwrites, memory, chat, report, waiting line', { timeout: 250_000 }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-multi-'));
  const projects = ['one', 'two'].map((name) => {
    const dir = path.join(base, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Demo</title><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="style.css"><div class="card">Card</div>');
    fs.writeFileSync(path.join(dir, 'style.css'), CSS);
    return dir;
  });
  const sites = await Promise.all(projects.map((dir) => serve((req, res) => {
    const name = req.url === '/' ? 'index.html' : req.url.slice(1);
    if (!['index.html', 'style.css'].includes(name)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': name.endsWith('.css') ? 'text/css' : 'text/html', 'cache-control': 'no-store' });
    return res.end(fs.readFileSync(path.join(dir, name)));
  })));

  // Each ticket asks for one property to change; what to look for follows the file as it is now.
  const WANT = {
    PADDING: [/padding: \d+px;/, 'padding: 16px;'], COLOR: [/color: \w+;/, 'color: navy;'], MARGIN: [/margin: \d+px?;|margin: 0;/, 'margin: 4px;'], GAP: [/gap: \d+px;/, 'gap: 12px;'],
    WIDE: [/(max-)?width: \d+px;/, 'max-width: 800px;'], NARROW: [/(max-)?width: \d+px;/, 'max-width: 600px;'],
  };
  let running = 0;
  let mostRunning = 0;
  const prompts = [];
  const provider = {
    name: 'test AI',
    status: async () => ({ installed: true, signedIn: true }),
    async complete({ prompt }) {
      prompts.push(prompt);
      running += 1;
      mostRunning = Math.max(mostRunning, running);
      await sleep(400);
      running -= 1;
      const key = prompt.match(/CHANGE-(\w+)/)?.[1];
      if (prompt.startsWith('Step 1')) return JSON.stringify({ title: `Ticket ${key}`, requirements: [`CHANGE-${key}`], types: ['functionality'], filesToRead: ['style.css'] });
      if (prompt.startsWith('Step 2')) {
        const css = prompt.slice(prompt.indexOf('label="file style.css"'));
        const [find, replace] = WANT[key];
        return JSON.stringify({ headline: key, finding: { category: 'design', verdict: 'verified' }, changes: [{ path: 'style.css', action: 'modify', reason: key, edits: [{ find: css.match(find)[0], replace }] }] });
      }
      if (prompt.startsWith('You are the assistant')) return JSON.stringify({ answer: `This is ticket ${key}.` });
      return JSON.stringify({ met: [], notMet: [], regressions: [] });
    },
  };
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(base, 'data') }), reloadDelayMs: 50 };
  const made = createApp(config, { provider, openEditor: async () => {} });
  made.settings.update({ claudeConnected: true });
  const ui = await serve(made.app);
  const browser = await chromium.launch({ executablePath: process.env.TASKFIXER_CHROMIUM });
  t.after(async () => { await browser.close(); await made.close(); [...sites, ui].forEach((s) => { s.server.closeAllConnections(); s.server.close(); }); });
  const api = async (route, body) => (await fetch(`${ui.url}/api${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) } : {})).json();
  const idsOf = [];
  for (const [i, folder] of projects.entries()) idsOf.push((await api('/projects', { folder, name: `Site ${i + 1}`, devUrl: sites[i].url, aiConsent: true })).id);
  const until = async (ids, wanted) => {
    for (let n = 0; n < 600; n += 1) {
      const tasks = (await api('/tasks')).filter((x) => ids.includes(x.id));
      if (tasks.every((x) => wanted.includes(x.status))) return tasks;
      await sleep(200);
    }
    throw new Error(`still ${(await api('/tasks')).map((x) => `${x.title}:${x.status}:${x.error}`).join(' ')}`);
  };

  // Five tickets from two projects, started together on the dashboard.
  const shots = process.env.UI_SHOTS;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const snap = async (name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  await page.goto(`${ui.url}/#/dashboard`);
  const wanted = [[0, 'PADDING'], [0, 'COLOR'], [0, 'MARGIN'], [1, 'GAP'], [1, 'PADDING']];
  for (let i = 1; i < wanted.length; i += 1) await page.getByRole('button', { name: 'Work on More Tickets' }).click();
  for (const [i, [p, key]] of wanted.entries()) {
    const box = page.locator('.ticket').nth(i);
    await box.getByLabel('Project folder').selectOption(idsOf[p]);
    await box.getByLabel('Client ticket').fill(`CHANGE-${key} please`);
  }
  await snap('m1-five-tickets');
  await page.getByRole('button', { name: 'Start all 5 tickets' }).click();
  await page.getByRole('heading', { name: /Multi-task workspace/ }).waitFor();
  await page.getByText('Waiting its turn').first().waitFor();
  await snap('m2-running');
  const all = (await api('/tasks')).map((x) => x.id);
  const done = await until(all, ['ready_for_push', 'failed', 'verification_failed']);
  assert.deepEqual(done.map((x) => x.status), Array(5).fill('ready_for_push'), done.map((x) => x.error).join());
  assert.ok(mostRunning > 1 && mostRunning <= 3, `ran side by side: ${mostRunning}`);
  const read = (i) => fs.readFileSync(path.join(projects[i], 'style.css'), 'utf8');
  for (const part of ['padding: 16px;', 'color: navy;', 'margin: 4px;']) assert.ok(read(0).includes(part), `${part} kept in ${read(0)}`);
  for (const part of ['gap: 12px;', 'padding: 16px;', 'color: black;']) assert.ok(read(1).includes(part), part);
  const detail = await Promise.all(all.map((id) => api(`/tasks/${id}`)));
  assert.ok(detail.some((x) => x.overlaps.length), 'tickets sharing a file are pointed out');

  // Two tickets that change the same line: the second is planned again on top, never written over blindly.
  const clash = await api('/run', { approved: true, tickets: ['WIDE', 'NARROW'].map((k) => ({ projectId: idsOf[0], text: `CHANGE-${k}` })) });
  const clashed = await until(clash.ids, ['ready_for_push', 'failed', 'verification_failed']);
  assert.deepEqual(clashed.map((x) => x.status), ['ready_for_push', 'ready_for_push'], clashed.map((x) => x.error).join());
  const logs = (await Promise.all(clash.ids.map((id) => api(`/tasks/${id}`)))).flatMap((x) => x.log.map((l) => l.message)).join('\n');
  assert.match(logs, /Planning again with the latest files/);
  assert.match(read(0), /max-width: (800|600)px;[\s\S]*padding: 16px;/);

  // Each ticket keeps its own chat and history.
  const [first, second] = detail;
  await api(`/tasks/${first.id}/chat`, { text: 'What is this ticket?' });
  assert.match(prompts.at(-1), new RegExp(first.title));
  assert.ok(!prompts.at(-1).includes(second.description), 'nothing from another ticket');
  assert.equal((await api(`/tasks/${first.id}/chat`)).messages.length, 2);
  assert.equal((await api(`/tasks/${second.id}/chat`)).messages.length, 0);

  // Verification: both pushed tickets are checked at the same time and completed.
  await api(`/tasks/${first.id}/verify`, { approved: true });
  await api(`/tasks/${second.id}/verify`, { approved: true });
  const verified = await until([first.id, second.id], ['completed', 'verification_failed']);
  assert.deepEqual(verified.map((x) => x.status), ['completed', 'completed'], verified.map((x) => x.error).join());

  // Each ticket has its own Figma link: add, change, remove.
  await page.goto(`${ui.url}/#/tasks/${first.id}`);
  const field = page.getByLabel('Figma design link');
  await field.fill('https://example.com/not-figma');
  await page.getByRole('button', { name: 'Add Figma link' }).click();
  await page.getByText('Not a Figma design link').waitFor();
  await field.fill('https://www.figma.com/design/AAA111/Home?node-id=1-2');
  await page.getByRole('button', { name: 'Add Figma link' }).click();
  await page.getByRole('link', { name: 'Open in Figma' }).waitFor();
  assert.match((await api(`/tasks/${first.id}`)).figmaUrl, /AAA111/);
  assert.equal((await api(`/tasks/${second.id}`)).figmaUrl, '', 'the other ticket has none');
  await field.fill('https://www.figma.com/design/BBB222/Home?node-id=3-4');
  await page.getByRole('button', { name: 'Save Figma link' }).click();
  await page.waitForFunction(() => document.querySelector('a[href*="BBB222"]'));
  await snap('m2b-figma');
  await page.getByRole('button', { name: 'Remove Figma link' }).click();
  await page.getByRole('button', { name: 'Add Figma link' }).waitFor();
  assert.equal((await api(`/tasks/${first.id}`)).figmaUrl, '');

  // Delete: asks first, removes only the ticket, and leaves the project files alone.
  const gone = detail[2];
  const filesBefore = [read(0), read(1)];
  await page.goto(`${ui.url}/#/tasks/${gone.id}`);
  page.once('dialog', (d) => { assert.match(d.message(), /project files and the original ticket are not changed/); d.dismiss(); });
  await page.getByRole('button', { name: 'Delete Task' }).click();
  assert.equal((await api(`/tasks/${gone.id}`)).id, gone.id, 'Cancel keeps it');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete Task' }).click();
  await page.waitForFunction(() => window.location.hash === '#/tasks');
  assert.match((await api(`/tasks/${gone.id}`)).error, /not found/);
  const left = await api('/tasks');
  assert.ok(!left.some((x) => x.id === gone.id));
  assert.deepEqual([read(0), read(1)], filesBefore);
  const others = await Promise.all(left.map((x) => api(`/tasks/${x.id}`)));
  assert.ok(others.every((x) => !x.overlaps?.some((o) => o.taskId === gone.id)));
  // Several at once from the list.
  const spare = await Promise.all([1, 2].map((n) => api('/tasks', { projectId: idsOf[0], description: `Spare ticket ${n}` })));
  await page.reload();
  for (const n of [1, 2]) await page.getByLabel(`Select Spare ticket ${n}`).check();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete 2 selected' }).click();
  await page.getByText('Spare ticket 1').waitFor({ state: 'detached' });
  assert.ok(!(await api('/tasks')).some((x) => spare.some((s) => s.id === x.id)));

  // Nothing saved for a deleted ticket stays behind.
  const data = config.dataDir;
  const mentions = (id) => fs.readdirSync(data, { recursive: true }).map(String).filter((f) => f.includes(id));
  const [, shared] = detail;
  const shot = (await api(`/tasks/${second.id}`)).before[0].file;
  const { path: copy } = await api(`/tasks/${second.id}/screenshot`, { file: shot });
  assert.ok(fs.existsSync(copy));
  await api(`/tasks/${second.id}/chat`, { text: 'Hello' });
  assert.ok(mentions(second.id).length > 2, 'chat, pictures and originals exist first');
  await api(`/tasks/${second.id}/delete`, { approved: true });
  assert.deepEqual(mentions(second.id), []);
  assert.ok(!fs.existsSync(copy), 'the copy saved for prnt.sc is removed');
  assert.ok(shared && mentions(first.id).length, 'other tickets keep theirs');

  const report = (await api(`/projects/${idsOf[0]}/report`)).markdown;
  assert.match(report, /ticket\(s\)[\s\S]*Push the changes/);
  assert.match((await api(`/tasks/${first.id}/report`)).markdown, /Work completed[\s\S]*Pending tasks/);

  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const route of ['dashboard', `tasks/${first.id}`, 'tasks', 'reports', 'signins', 'settings']) {
      await page.goto(`${ui.url}/#/${route}`);
      await page.locator(route === 'dashboard' ? '.dashboard-hero' : '.page-title').waitFor();
      await page.waitForTimeout(500);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `/${route} overflows at ${width}px`);
      await snap(`m3-${width}-${route.split('/')[0] || 'home'}`);
    }
    await page.goto(`${ui.url}/#/reports`);
    await page.getByRole('button', { name: 'Site 1' }).click();
    await page.getByRole('dialog').getByText('Project report: Site 1').waitFor();
    await snap(`m4-${width}-project-report`);
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  }
  // Removing a project from the tool takes its tickets with it and leaves the folder alone.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${ui.url}/#/projects`);
  const kept = fs.readFileSync(path.join(projects[0], 'style.css'), 'utf8');
  const theirs = (await api('/tasks')).filter((x) => x.projectId === idsOf[0]).map((x) => x.id);
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Remove Project' }).and(page.locator('section.card', { hasText: 'Site 1' }).getByRole('button')).click();
  await page.getByRole('heading', { name: 'Site 1', exact: true }).waitFor({ state: 'detached' });
  // It waits under "Recently deleted" until it is deleted for good.
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete forever' }).click();
  await page.getByRole('heading', { name: 'Recently deleted' }).waitFor({ state: 'detached' });
  assert.ok(!(await api('/projects')).some((x) => x.id === idsOf[0]));
  assert.ok(!(await api('/tasks')).some((x) => x.projectId === idsOf[0]));
  for (const id of theirs) assert.deepEqual(mentions(id), []);
  assert.equal(fs.readFileSync(path.join(projects[0], 'style.css'), 'utf8'), kept);
  assert.deepEqual(errors, []);
});
