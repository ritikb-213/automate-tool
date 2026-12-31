// Online: the folder chosen when the project is added receives the fix by itself, with no save button.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';

test('a fix is saved into the chosen folder without pressing anything', { skip: !fs.existsSync(path.join(import.meta.dirname, '..', 'web', 'dist')) }, async (t) => {
  process.env.HOST = '0.0.0.0';
  t.after(() => delete process.env.HOST);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-auto-'));
  const provider = {
    name: 't',
    status: async () => ({ installed: true, signedIn: true }),
    complete: async ({ prompt }) => (prompt.startsWith('Step 1')
      ? JSON.stringify({ title: 'Colour', expectedOutcome: 'blue', filesToRead: ['style.css'], questions: [] })
      : JSON.stringify({ finding: { category: 'css', verdict: 'verified' }, headline: 'Blue', changes: [{ path: 'style.css', action: 'modify', reason: 'r', edits: [{ find: 'red', replace: 'blue' }] }] })),
  };
  const config = { dataDir: path.join(dir, 'state'), projectsDir: path.join(dir, 'projects'), backupDir: path.join(dir, 'backups'), port: 0, aiModel: 'x', vscodePath: '', allowedOrigins: [], trustProxyHops: 1 };
  const { app, close } = createApp(config, { provider });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const browser = await chromium.launch(process.env.TASKFIXER_CHROMIUM ? { executablePath: process.env.TASKFIXER_CHROMIUM, args: ['--no-sandbox'] } : {});
  t.after(async () => { await browser.close(); server.close(); await close(); });
  const page = await browser.newPage();
  // The folder window cannot be driven by a test: the browser's private folder stands in for the chosen one.
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle('my-site', { create: true });
      const out = await (await folder.getFileHandle('style.css', { create: true })).createWritable();
      await out.write('a { color: red; }\n');
      await out.close();
      return folder;
    };
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body) => page.evaluate(async ([u, b]) => (await fetch(`/api${u}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(b) })).json(), [url, body]);
  const get = (url) => page.evaluate(async (u) => (await fetch(`/api${u}`)).json(), url);
  const until = async (id, status) => {
    for (let i = 0; i < 100; i += 1) { if ((await get(`/tasks/${id}`)).status === status) return; await page.waitForTimeout(100); }
    assert.fail(`task did not reach ${status}`);
  };
  await page.goto(base);
  await post('/auth/register', { email: 'kim@example.com', password: 'Str0ng-pass!' });
  await page.goto(`${base}/#/projects`);
  await page.reload();
  await page.getByRole('button', { name: 'Choose folder from your computer' }).click();
  await page.getByText('files copied').waitFor();
  await page.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: 'Add project' }).first().click();
  await page.getByRole('heading', { name: 'my-site' }).waitFor();
  const [project] = await get('/projects');
  const task = await post('/tasks', { projectId: project.id, title: 'Colour', description: 'Make links blue', pageUrls: ['https://example.com'] });
  await post(`/tasks/${task.id}/analyze`, {});
  await until(task.id, 'awaiting_approval');
  await post(`/tasks/${task.id}/approve`, { approved: true });
  for (let i = 0; i < 100 && !(await get(`/tasks/${task.id}`)).changes?.length; i += 1) await page.waitForTimeout(100);
  await page.goto(`${base}/#/tasks/${task.id}`);
  await page.getByText('Auto save is on').waitFor({ timeout: 30_000 });
  const saved = await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('my-site');
    return (await (await folder.getFileHandle('style.css')).getFile()).text();
  });
  assert.equal(saved, 'a { color: blue; }\n');
  assert.equal(await page.getByRole('button', { name: 'Turn on auto save' }).count(), 0);
});
