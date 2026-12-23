// "Start Fixes Now": one click from the dashboard. Only Claude and VS Code are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { makeWorkFolder } from '../server/ai/provider.js';
import { FOLLOWUP } from '../server/ai/prompts.js';

const CSS = '.task-card {\n  width: 900px;\n}\n';
const serve = (handler) => new Promise((r) => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => r({ server: s, url: `http://127.0.0.1:${s.address().port}` })); });

test('start fixes: open VS Code, change, stop, check after the push, repair, report; stop on blockers', { timeout: 200_000 }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-auto-'));
  const project = path.join(base, 'site');
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  fs.writeFileSync(path.join(project, '.git/HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(project, 'index.html'), '<!doctype html><title>Demo</title><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="style.css"><div class="task-card">Card</div>');
  fs.writeFileSync(path.join(project, 'style.css'), CSS);
  fs.writeFileSync(path.join(project, 'login.js'), 'export const name = 1;\n');
  // The project's own test fails while the stylesheet says BROKEN.
  fs.writeFileSync(path.join(project, 'check.cjs'), "process.exit(require('fs').readFileSync('style.css','utf8').includes('BROKEN') ? 1 : 0);\n");
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ scripts: { test: 'node check.cjs' } }));

  const site = await serve((req, res) => {
    const name = req.url === '/' ? 'index.html' : req.url.slice(1);
    if (!['index.html', 'style.css'].includes(name)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': name.endsWith('.css') ? 'text/css' : 'text/html', 'cache-control': 'no-store' });
    return res.end(fs.readFileSync(path.join(project, name)));
  });

  let mode = 'repair';
  let answered = false;
  const change = (file, find, replace) => [{ path: file, action: 'modify', reason: 'requested', edits: [{ find, replace }] }];
  const provider = {
    name: 'test AI',
    status: async () => ({ installed: true, signedIn: true }),
    async complete({ prompt }) {
      if (prompt.startsWith('Step 1')) return JSON.stringify({ title: 'Card width', requirements: ['Card fits on mobile'], filesToRead: ['style.css', 'login.js'] });
      if (prompt.startsWith('Step 2')) {
        answered ||= prompt.includes('The big card');
        const finding = { category: 'design', verdict: 'verified', problem: 'Too wide', plan: 'Use max-width' };
        if (mode === 'question') return JSON.stringify({ finding, changes: [], questions: ['Which card do you mean?'] });
        if (mode === 'risky') return JSON.stringify({ finding, changes: change('login.js', 'name = 1', 'name = 2') });
        return JSON.stringify({ headline: 'Card shrinks to fit.', finding, changes: change('style.css', 'width: 900px;', mode === 'repair' ? 'max-width: 900px; /* BROKEN */' : 'max-width: 640px;') });
      }
      if (prompt.startsWith(FOLLOWUP)) {
        assert.match(prompt, /npm run test/);
        return JSON.stringify({ changes: change('style.css', ' /* BROKEN */', '') });
      }
      return JSON.stringify({ met: ['Card fits on mobile'], notMet: [], regressions: [] });
    },
  };
  const opened = [];
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(base, 'data') }), reloadDelayMs: 100 };
  const created = createApp(config, { provider, openEditor: async (folder) => { opened.push(folder); }, pickFolder: async () => project });
  const { app, close } = created;
  created.settings.update({ autonomous: false }); // this test walks through the manual buttons
  const ui = await serve(app);
  const browser = await chromium.launch({ executablePath: process.env.TASKFIXER_CHROMIUM });
  t.after(async () => { await browser.close(); await close(); [site, ui].forEach((s) => { s.server.closeAllConnections(); s.server.close(); }); });
  const api = async (route, body) => (await fetch(`${ui.url}/api${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) } : {})).json();
  const settled = async (id) => {
    for (;;) {
      const task = await api(`/tasks/${id}`);
      if (!['pending', 'queued', 'analyzing', 'in_progress', 'awaiting_approval', 'pushed', 'verifying'].includes(task.status) || task.error) return task;
      await new Promise((r) => setTimeout(r, 200));
    }
  };
  const snap = async (page, name) => process.env.UI_SHOTS && page.screenshot({ path: path.join(process.env.UI_SHOTS, `${name}.png`), fullPage: true });

  await api('/claude/connect', {});
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${ui.url}/#/dashboard`);
  await page.getByRole('button', { name: 'Add Folder' }).click();
  await page.getByLabel('Website address', { exact: false }).fill(site.url);
  await page.getByText('I allow task text').click();
  await page.getByRole('button', { name: 'Save project' }).click();
  await page.getByLabel('Client ticket').fill('The card is too wide on phones.');
  assert.deepEqual(opened, [project], 'adding the folder opens it in VS Code');
  await snap(page, '20-ticket');
  await page.getByRole('button', { name: 'Start Fixes Now' }).click();
  // The code is written; nothing is tested until the push is confirmed.
  await page.getByRole('button', { name: 'I Have Pushed the Changes – Start Verification' }).waitFor({ timeout: 90_000 });
  assert.equal(await page.locator('.workspace__head .status--completed').count(), 0, 'not completed before verification');
  await snap(page, '20b-ready');
  const [{ id: first }] = await api('/tasks');
  const stopped = await api(`/tasks/${first}`);
  assert.deepEqual(stopped.steps.slice(0, 6).map((s) => s.label), ['Opening Project in VS Code', 'Reading Client Ticket', 'Analyzing Project Files', 'Identifying Issues', 'Implementing Fixes', 'Updating CSS and UI']);
  assert.ok(stopped.steps.slice(7).every((s) => s.state === 'pending'), 'no later stage has started');
  assert.deepEqual([stopped.commands?.length || 0, stopped.validation.length, stopped.after.length], [0, 0, 0], 'nothing was tested before the confirmation');
  await page.getByRole('button', { name: 'I Have Pushed the Changes – Start Verification' }).click();
  // The project's own test now fails, and the errors are shown.
  await page.getByRole('button', { name: 'Fix these problems' }).waitFor({ timeout: 90_000 });
  await snap(page, '20c-failed');
  await page.getByRole('button', { name: 'Fix these problems' }).click();
  // After a repair the tool re-checks by itself once you have confirmed a push; the button may or may not still be there.
  await page.getByRole('button', { name: /I Have Pushed the Changes|Fixes Completed/ }).first().waitFor({ timeout: 90_000 });
  const again = page.getByRole('button', { name: 'I Have Pushed the Changes – Start Verification' });
  if (await again.count()) await again.click({ timeout: 10_000 }).catch(() => {});
  await page.getByRole('button', { name: 'Fixes Completed' }).waitFor({ timeout: 90_000 });
  await snap(page, '21-completed');
  assert.equal(fs.readFileSync(path.join(project, 'style.css'), 'utf8'), '.task-card {\n  max-width: 900px;\n}\n', 'changed in place and repaired');
  assert.equal(opened.at(-1), project);
  assert.deepEqual(fs.readdirSync(project).sort(), ['.git', 'check.cjs', 'index.html', 'login.js', 'package.json', 'style.css'], 'no copies or extra folders');
  assert.deepEqual(fs.readdirSync(path.join(project, '.git')), ['HEAD']);

  // Blockers are reported, and nothing is written.
  const [{ id: projectId }] = await api('/projects');
  const run = async () => {
    const task = await api('/tasks', { projectId, description: 'Another ticket' });
    await api(`/tasks/${task.id}/autofix`, { approved: true });
    return settled(task.id);
  };
  const before = fs.readFileSync(path.join(project, 'style.css'), 'utf8') + fs.readFileSync(path.join(project, 'login.js'), 'utf8');
  mode = 'question';
  const asked = await run();
  assert.match(asked.error, /Which card/);
  // Answering on the task page carries the same run on, with the answer.
  await page.goto(`${ui.url}/#/tasks/${asked.id}`);
  await page.getByLabel('Your answers').fill('The big card');
  await page.getByRole('button', { name: 'Send answer and continue fixing' }).click();
  for (let i = 0; i < 100 && !answered; i += 1) await new Promise((r) => setTimeout(r, 200));
  assert.ok(answered, 'the answer reaches Claude');
  await settled(asked.id);
  mode = 'risky';
  const risky = await run();
  assert.match(risky.error, /need your OK/);
  assert.equal(risky.status, 'awaiting_approval');
  assert.equal(fs.readFileSync(path.join(project, 'style.css'), 'utf8') + fs.readFileSync(path.join(project, 'login.js'), 'utf8'), before);
  await page.goto(`${ui.url}/#/tasks/${risky.id}`);
  await page.getByText('Stopped', { exact: false }).first().waitFor().catch(() => {});
  await snap(page, '22-blocked');

  // Without a working website the files are changed, but it is not called verified.
  mode = 'plain';
  await api(`/projects/${projectId}`, { devUrl: '' });
  fs.writeFileSync(path.join(project, 'style.css'), CSS);
  const unchecked = await run();
  assert.equal(unchecked.status, 'ready_for_push');
  assert.match(fs.readFileSync(path.join(project, 'style.css'), 'utf8'), /640px/);
  await api(`/tasks/${unchecked.id}/verify`, { approved: true });
  const failed = await settled(unchecked.id);
  assert.equal(failed.status, 'verification_failed');
  assert.match(failed.issues.join(), /No website address/);
  assert.equal(failed.steps.find((s) => s.key === 'verify').state, 'failed');
  assert.match((await api(`/tasks/${unchecked.id}/complete`, { approved: true })).error, /only after verification has passed/);
});

test('the folder given to Claude Code is named in full', () => {
  const dir = makeWorkFolder();
  assert.equal(dir, fs.realpathSync.native(dir));
  fs.rmSync(dir, { recursive: true });
});
