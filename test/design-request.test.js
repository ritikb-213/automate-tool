// "Make the banner look better" is a design request: an answer that changes nothing is asked again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore, newId } from '../server/store.js';
import { createPipeline } from '../server/workflow/pipeline.js';

test('a design request is not dropped as "not reproduced"', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-design-'));
  const folder = path.join(dir, 'site');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'style.css'), '.hero { background: #000; }\n');
  let proposals = 0;
  const provider = { name: 't', complete: async ({ prompt }) => {
    if (prompt.startsWith('Step 1')) return JSON.stringify({ title: 'Improve Hero Banner Gradient', expectedOutcome: 'a better gradient', filesToRead: ['style.css'], questions: [] });
    proposals += 1;
    if (proposals === 1) return JSON.stringify({ finding: { category: 'design', verdict: 'not_reproduced', evidence: 'looks fine' }, changes: [] });
    return JSON.stringify({ finding: { category: 'design', verdict: 'verified' }, headline: 'New gradient', changes: [{ path: 'style.css', action: 'modify', reason: 'r', edits: [{ find: '#000', replace: 'linear-gradient(#123, #456)' }] }] });
  } };
  const store = createStore(path.join(dir, 'state'));
  const config = { dataDir: path.join(dir, 'state'), backupDir: path.join(dir, 'backups') };
  const pipeline = createPipeline({ config, store, browser: { capture: async () => [] }, provider });
  const project = pipeline.addProject({ name: 'Site', folder, aiConsent: true });
  const made = pipeline.createTask({ projectId: project.id, title: 'Improve Hero Banner Gradient', description: 'Banner gradient not looking good, make it better', pageUrls: [] });
  await pipeline.analyze(made.id);
  const task = store.get('tasks', made.id);
  assert.equal(proposals, 2);
  assert.equal(task.status, 'awaiting_approval', task.error || task.questions?.join());
  assert.equal(task.plan.length, 1);
});
