// Autonomous mode: the tool installs, fixes and re-checks by itself, and the chat does the work it is asked for.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const project = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-auto-'));
  const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
  put('package.json', JSON.stringify({ name: 'site', dependencies: { 'fake-slick': 'file:./vendor/fake-slick' } }, null, 2));
  put('vendor/fake-slick/package.json', JSON.stringify({ name: 'fake-slick', version: '1.0.0' }));
  put('src/Home.jsx', 'export default function Home() {\n  return <div className="home">Hi</div>;\n}\n');
  return dir;
};
async function harness(t, { autonomous = true, chat } = {}) {
  const dir = project();
  const prompts = [];
  const provider = {
    name: 'test', status: async () => ({ installed: true, signedIn: true }),
    async complete({ prompt }) {
      prompts.push(prompt);
      if (prompt.startsWith('Step 1')) return JSON.stringify({ title: 'Slider', requirements: ['Use fake-slick'], types: ['functionality'], filesToRead: ['src/Home.jsx'] });
      if (prompt.startsWith('Step 2')) return JSON.stringify({ headline: 'Add slider', finding: { category: 'design', verdict: 'verified' }, changes: [{ path: 'src/Home.jsx', action: 'modify', reason: 'slider', edits: [{ find: 'export default function Home() {', replace: "import Slider from 'fake-slick';\nexport default function Home() {" }] }] });
      if (prompt.startsWith('You are the assistant')) return JSON.stringify(chat || { answer: 'ok' });
      return JSON.stringify({ met: [], notMet: [], regressions: [] });
    },
  };
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-auto-data-')), 'data') }), reloadDelayMs: 50 };
  const made = createApp(config, { provider, openEditor: async () => {} });
  made.settings.update({ claudeConnected: true, autonomous });
  const server = await new Promise((r) => { const s = made.app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(async () => { server.closeAllConnections(); server.close(); await made.close(); });
  const api = async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) } : {})).json();
  const { id: projectId } = await api('/projects', { folder: dir, name: 'Auto', aiConsent: true });
  const until = async (fn, what) => { for (let n = 0; n < 300; n += 1) { const v = await fn(); if (v) return v; await sleep(200); } throw new Error(`timed out: ${what}`); };
  const installed = () => fs.existsSync(path.join(dir, 'node_modules', 'fake-slick', 'package.json'));
  return { api, dir, projectId, until, installed, prompts, made };
}

test('autonomous: a change that needs a package gets it installed with no click', { timeout: 120_000 }, async (t) => {
  const { api, projectId, until, installed, dir } = await harness(t);
  const manifest = fs.readFileSync(path.join(dir, 'package.json'), 'utf8');
  const { ids } = await api('/run', { approved: true, tickets: [{ projectId, text: 'Add a slider' }] });
  await until(async () => installed(), 'package installed by itself');
  const task = await until(async () => { const x = await api(`/tasks/${ids[0]}`); return /Automatic repair finished/.test(x.log.map((l) => l.message).join('\n')) && x; }, 'repair finished');
  assert.match(task.log.map((l) => l.message).join('\n'), /Autonomous mode: the tool is repairing this by itself/);
  assert.equal(task.status, 'ready_for_push', 'still waits for your push; nothing is pushed');
  assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), manifest, 'package.json untouched');
  assert.ok(task.fileChecks.every((c) => c.status !== 'fail'));
});

test('autonomous mode off: nothing is installed until you ask', { timeout: 120_000 }, async (t) => {
  const { api, projectId, until, installed } = await harness(t, { autonomous: false });
  const { ids } = await api('/run', { approved: true, tickets: [{ projectId, text: 'Add a slider' }] });
  await until(async () => (await api(`/tasks/${ids[0]}`)).status === 'ready_for_push', 'ready');
  await sleep(1500);
  assert.equal(installed(), false);
});

test('chat does the work it is asked for instead of telling you to do it', { timeout: 120_000 }, async (t) => {
  const h = await harness(t, { autonomous: false, chat: { answer: 'Installing it now.', do: 'repair' } });
  const { api, projectId, until, installed } = h;
  const { ids } = await api('/run', { approved: true, tickets: [{ projectId, text: 'Add a slider' }] });
  await until(async () => (await api(`/tasks/${ids[0]}`)).status === 'ready_for_push', 'ready');
  assert.equal(installed(), false);
  // A question only answers.
  h.made.settings.update({ autonomous: true });
  await api(`/tasks/${ids[0]}/chat`, { text: 'Why is this failing?' });
  await sleep(800);
  assert.equal(installed(), false, 'a question changes nothing');
  // A request is carried out.
  const reply = await api(`/tasks/${ids[0]}/chat`, { text: 'Please install it and fix this' });
  assert.match(reply.messages.at(-1).started, /Started: installing what is missing/);
  await until(async () => installed(), 'installed from the chat request');
  assert.ok(h.prompts.some((p) => /Never tell the person to run a command/.test(p)));
});
