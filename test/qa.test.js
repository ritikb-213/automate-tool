// QA of the whole repair loop on a real page: a change breaks the phone layout, the tool finds the exact
// element, fixes it, checks again, and the report shows the problem as fixed. Real browser, fake AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';

const serve = (handler) => new Promise((r) => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => r({ server: s, url: `http://127.0.0.1:${s.address().port}` })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function harness(t, fixer) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-qa-'));
  const dir = path.join(base, 'site');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>QA</title><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="style.css"><body style="margin:0"><div class="card">Card</div><p class="note">Keep this</p></body>');
  fs.writeFileSync(path.join(dir, 'style.css'), '.card {\n  width: 300px;\n  color: black;\n}\n.note {\n  color: green;\n}\n');
  const site = await serve((req, res) => {
    const name = req.url === '/' ? 'index.html' : req.url.slice(1);
    if (!['index.html', 'style.css'].includes(name)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': name.endsWith('.css') ? 'text/css' : 'text/html', 'cache-control': 'no-store' });
    return res.end(fs.readFileSync(path.join(dir, name)));
  });
  const prompts = [];
  const provider = {
    name: 'QA AI',
    status: async () => ({ installed: true, signedIn: true }),
    async complete({ prompt }) {
      prompts.push(prompt);
      if (prompt.startsWith('Step 1')) return JSON.stringify({ title: 'Wider card', requirements: ['Make the card wider and bold'], types: ['functionality'], filesToRead: ['style.css'] });
      if (prompt.startsWith('Step 2')) {
        // The first attempt is careless: a fixed 900px width, which breaks phones.
        return JSON.stringify({ headline: 'Widen the card', finding: { category: 'design', verdict: 'verified' }, changes: [{ path: 'style.css', action: 'modify', reason: 'wider', edits: [{ find: 'width: 300px;', replace: 'width: 900px;\n  font-weight: bold;' }] }] });
      }
      if (prompt.startsWith('This ticket was already worked on')) return fixer(prompt);
      return JSON.stringify({ met: ['The card is wider and bold'], notMet: [], regressions: [] });
    },
  };
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(base, 'data') }), reloadDelayMs: 50 };
  const made = createApp(config, { provider, openEditor: async () => {} });
  made.settings.update({ claudeConnected: true });
  const ui = await serve(made.app);
  t.after(async () => { await made.close(); [site, ui].forEach((s) => { s.server.closeAllConnections(); s.server.close(); }); });
  const api = async (route, body) => (await fetch(`${ui.url}/api${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) } : {})).json();
  const until = async (id, wanted) => {
    for (let n = 0; n < 600; n += 1) {
      const task = await api(`/tasks/${id}`);
      if (wanted.includes(task.status)) return task;
      await sleep(200);
    }
    throw new Error(`still ${(await api(`/tasks/${id}`)).status}`);
  };
  const css = () => fs.readFileSync(path.join(dir, 'style.css'), 'utf8');

  const { id: projectId } = await api('/projects', { folder: dir, name: 'QA', devUrl: site.url, aiConsent: true });
  return { api, until, css, dir, prompts, projectId };
}

test('QA: a change that breaks the phone layout is found, fixed, verified and reported', { timeout: 200_000 }, async (t) => {
  const { api, until, css, prompts, projectId } = await harness(t, (prompt) => {
    if (!/Caused by: [^\n]*card/.test(prompt)) return JSON.stringify({ headline: 'no evidence', changes: [] });
    return JSON.stringify({ headline: 'Let the card shrink on small screens', changes: [{ path: 'style.css', action: 'modify', reason: 'root cause: fixed width', edits: [{ find: 'width: 900px;', replace: 'width: 100%;\n  max-width: 900px;' }] }] });
  });
  const run = await api('/run', { approved: true, tickets: [{ projectId, text: 'Make the card wider and bold' }] });
  const id = run.ids[0];
  await until(id, ['ready_for_push']);
  assert.match(css(), /width: 900px;/, 'the careless first change was written');

  // Nothing is tested before the push is confirmed. Then the exact cause is named.
  await api(`/tasks/${id}/verify`, { approved: true });
  const failed = await until(id, ['verification_failed', 'completed']);
  assert.equal(failed.status, 'verification_failed');
  const over = failed.diagnosis.find((f) => f.kind === 'layout-overflow');
  assert.ok(over, `diagnosis: ${JSON.stringify(failed.diagnosis)}`);
  assert.match(over.cause, /card/);
  assert.ok(failed.problemLog.some((p) => p.status === 'open'));

  // One click: fix, verify again.
  assert.match((await api(`/tasks/${id}/autorepair`, {})).error, /needs your approval/);
  await api(`/tasks/${id}/autorepair`, { approved: true });
  const fixed = await until(id, ['verification_passed', 'completed', 'failed']);
  assert.ok(['verification_passed', 'completed'].includes(fixed.status), `${fixed.status} ${fixed.error} ${fixed.issues}`);
  const after = css();
  assert.match(after, /max-width: 900px;/);
  assert.match(after, /font-weight: bold;/, 'the requested change is kept');
  assert.match(after, /color: green;/, 'unrelated styles are untouched');
  assert.doesNotMatch(after, /!important|overflow: hidden/, 'no workaround');
  const repairPrompt = prompts.find((p) => p.startsWith('This ticket was already worked on'));
  assert.match(repairPrompt, /Do not ask questions/);
  assert.match(repairPrompt, /file style\.css/, 'the stylesheet the problem lives in was given to Claude');
  assert.match(repairPrompt, /desktop, tablet and phone/);

  // The report: problem, cause, solution, verification.
  const entry = fixed.problemLog.find((p) => /scrolls sideways/.test(p.title));
  assert.ok(entry, JSON.stringify(fixed.problemLog));
  assert.equal(entry.status, 'resolved');
  assert.match(entry.solution, /shrink on small screens/);
  assert.match(entry.cause, /card/);
  assert.ok(fixed.problemLog.every((p) => p.status === 'resolved'));
});

test('QA: when fixes keep failing, the tool stops with a clear message instead of looping or faking success', { timeout: 280_000 }, async (t) => {
  let fixes = 0;
  const { api, until, css, projectId } = await harness(t, () => {
    fixes += 1;
    // A fix that changes something harmless and leaves the real problem.
    return JSON.stringify({ headline: `Try ${fixes}`, changes: [{ path: 'style.css', action: 'modify', reason: 'guess', edits: [{ find: 'color: green;', replace: `color: green;\n  margin: ${fixes}px;` }] }] });
  });
  const run = await api('/run', { approved: true, tickets: [{ projectId, text: 'Make the card wider and bold' }] });
  const id = run.ids[0];
  await until(id, ['ready_for_push']);
  await api(`/tasks/${id}/verify`, { approved: true });
  await until(id, ['verification_failed']);
  await api(`/tasks/${id}/autorepair`, { approved: true });
  for (let n = 0; n < 900; n += 1) {
    const task = await api(`/tasks/${id}`);
    if (/Automatic repair stopped/.test(task.log.map((l) => l.message).join('\n')) && ['verification_failed', 'failed'].includes(task.status)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const task = await api(`/tasks/${id}`);
  assert.equal(task.status, 'verification_failed', 'never reported as passed');
  assert.ok(fixes >= 1 && fixes <= 4, `tried ${fixes} times`);
  assert.match(task.repairStop, /same problems are still there|Problems remain/);
  assert.ok(task.problemLog.some((p) => /scrolls sideways/.test(p.title) && p.status === 'open'), 'the report still shows it as open');
  assert.equal(task.problemLog.length, 1, `one cause is listed once: ${JSON.stringify(task.problemLog.map((p) => p.title))}`);
  assert.equal(task.issues.length, 1, 'and is not repeated under "What is wrong"');
  assert.match(css(), /width: 900px;/, 'the page is still broken, and the tool says so');
});
