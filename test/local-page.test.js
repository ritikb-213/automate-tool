// Online, a localhost page and uninstalled packages are not reported as faults of the fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../server/store.js';
import { createPipeline } from '../server/workflow/pipeline.js';

test('verification does not fail because the server cannot reach the computer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-local-'));
  const folder = path.join(dir, 'site');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ scripts: { build: 'vite build', lint: 'oxlint' } }));
  fs.writeFileSync(path.join(folder, 'style.css'), 'a { color: red; }\n');
  const provider = { name: 't', complete: async ({ prompt }) => (prompt.startsWith('Step 1')
    ? JSON.stringify({ title: 'Colour', filesToRead: ['style.css'], questions: [] })
    : JSON.stringify({ finding: { category: 'css', verdict: 'verified' }, changes: [{ path: 'style.css', action: 'modify', reason: 'r', edits: [{ find: 'red', replace: 'blue' }] }] })) };
  const store = createStore(path.join(dir, 'state'));
  const config = { dataDir: path.join(dir, 'state'), backupDir: path.join(dir, 'backups'), hosted: true };
  const pipeline = createPipeline({ config, store, provider, browser: { capture: async () => assert.fail('the server must not open localhost') } });
  const project = pipeline.addProject({ name: 'Site', folder, aiConsent: true });
  const { id } = pipeline.createTask({ projectId: project.id, title: 'Colour', description: 'Links must be blue', pageUrls: ['http://localhost:5173/'] });
  await pipeline.analyze(id);
  await pipeline.approve(id, { approved: true });
  await pipeline.verify(id);
  const task = store.get('tasks', id);
  assert.equal(task.status, 'fixed', `${task.error} ${task.issues?.join(' | ')}`);
  assert.deepEqual(task.issues, []);
  pipeline.complete(id, { approved: true });
});
