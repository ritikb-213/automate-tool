// Self-healing: Resolved means verified; interrupted or stopped work is picked up again, safely and a limited number of times.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';

test('self-check reopens a false "resolved", retries a stopped repair twice at most, and remembers lessons', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-self-root-'));
  fs.writeFileSync(path.join(root, 'a.js'), 'export const a = 1;');
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  const provider = { name: 'test', status: async () => ({ installed: true, signedIn: true }), complete: async () => JSON.stringify({}) };
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-self-data-')), 'data') }), reloadDelayMs: 50 };
  const made = createApp(config, { provider, openEditor: async () => {} });
  made.settings.update({ claudeConnected: true, autonomous: true });
  const server = await new Promise((r) => { const s = made.app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(async () => { server.closeAllConnections(); server.close(); await made.close(); });
  const call = async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) } : {})).json();
  const { id: projectId } = await call('/projects', { folder: root, name: 'Self', aiConsent: true });
  const { id } = await call('/tasks', { projectId, description: 'Check' });
  const patch = (fields) => { const task = made.store.get('tasks', id); Object.assign(task, fields); made.store.save('tasks', task); };
  const get = () => made.store.get('tasks', id);

  // 1. "Completed" with a problem still on record is reopened.
  patch({ status: 'completed', issues: ['Layout: Text overlaps: h2.a over p.b'] });
  const out = await call('/selfcheck', {});
  assert.match(out.notes.join(' '), /Reopened/);
  assert.equal(get().status, 'verification_failed');
  assert.match(get().error, /Reopened by the self-check/);

  // A clean completed ticket is left alone.
  patch({ status: 'completed', issues: [], diagnosis: [], validation: [], review: { notMet: [], regressions: [], unconfirmed: [] } });
  assert.deepEqual((await call('/selfcheck', {})).notes, []);
  assert.equal(get().status, 'completed');

  // 2. A stopped repair is retried, but only twice, and not sooner than ten minutes after it stopped.
  patch({ status: 'verification_failed', issues: ['x'], changes: [{ path: 'a.js', action: 'modify', diff: '+x' }], repairStop: 'stopped', repairStoppedAt: new Date().toISOString(), selfHeals: 0 });
  assert.deepEqual(made.pipeline.selfCheck(), [], 'too soon');
  const later = Date.now() + 11 * 60_000;
  assert.match(made.pipeline.selfCheck({ now: later }).join(' '), /Retried the repair/);
  assert.equal(get().selfHeals, 1);
  await new Promise((r) => setTimeout(r, 800)); // let that repair finish (it fails here: nothing to fix)
  patch({ status: 'verification_failed', repairStop: 'stopped again', repairStoppedAt: new Date().toISOString() });
  assert.match(made.pipeline.selfCheck({ now: later + 11 * 60_000 }).join(' '), /Retried/);
  assert.equal(get().selfHeals, 2);
  await new Promise((r) => setTimeout(r, 800));
  patch({ status: 'verification_failed', repairStop: 'still stopped', repairStoppedAt: new Date().toISOString() });
  assert.deepEqual(made.pipeline.selfCheck({ now: later + 30 * 60_000 }), [], 'two retries are the limit');

  // 3. With autonomous mode off, nothing is started by itself (reopening is still done).
  made.settings.update({ autonomous: false });
  patch({ selfHeals: 0, status: 'verification_failed', repairStop: 'stopped', repairStoppedAt: new Date(0).toISOString() });
  assert.deepEqual(made.pipeline.selfCheck({ now: later }), []);

  // 4. A root cause that was fixed is kept with the project.
  const task = get();
  Object.assign(task, { diagnosis: [], validation: [], review: null, problemLog: [{ key: 'package-required:react-slick', title: 'react-slick is not installed', cause: 'The ticket asks for it', status: 'open', solution: 'Installed react-slick' }] });
  made.pipeline.recordProblems(task);
  const project = made.store.get('projects', projectId);
  assert.equal(project.lessons.length, 1);
  assert.match(project.lessons[0].problem, /react-slick/);
});
