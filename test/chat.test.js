// The ticket chat always answers, and a request for work starts the work.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';

test('chat keeps reading files until it can answer, and "check & fix" starts real work', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-chat-root-'));
  fs.writeFileSync(path.join(root, 'a.js'), 'export const a = 1;');
  fs.writeFileSync(path.join(root, 'b.js'), 'export const b = 2;');
  fs.writeFileSync(path.join(root, 'c.js'), 'export const c = 3;');
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  let calls = 0;
  const seen = [];
  const provider = {
    name: 'test', status: async () => ({ installed: true, signedIn: true }),
    async complete({ prompt }) {
      if (prompt.includes('Conversation:')) {
        calls += 1;
        seen.push(prompt.includes('Answer now'));
        const n = calls;
        // Asks for a new file every time: it used to end in "I could not answer that".
        if (n <= 3) return JSON.stringify({ answer: '', needFiles: [['a.js'], ['b.js'], ['c.js']][n - 1] });
        return JSON.stringify({ answer: 'Here is what I found.', needFiles: [] });
      }
      return JSON.stringify({});
    },
  };
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-chat-data-')), 'data') }), reloadDelayMs: 50 };
  const made = createApp(config, { provider, openEditor: async () => {} });
  made.settings.update({ claudeConnected: true });
  const server = await new Promise((r) => { const s = made.app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(async () => { server.closeAllConnections(); server.close(); await made.close(); });
  const call = async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) } : {})).json();
  const { id: projectId } = await call('/projects', { folder: root, name: 'Chat', aiConsent: true });
  const { id } = await call('/tasks', { projectId, description: 'Check' });
  const out = await call(`/tasks/${id}/chat`, { text: 'Why is this slow?' });
  assert.equal(out.messages.at(-1).text, 'Here is what I found.');
  assert.deepEqual(out.messages.at(-1).filesRead, ['a.js', 'b.js', 'c.js']);
  assert.equal(seen[0], false);
  assert.equal(seen.slice(1).every(Boolean), true, 'after the first round it is told to answer');

  // Even when it never gives an answer, a request for work is acted on and the person is told.
  provider.complete = async () => JSON.stringify({ answer: '', needFiles: [] });
  const task = made.store.get('tasks', id);
  task.changes = [{ path: 'a.js', action: 'modify', diff: '+x' }];
  task.status = 'verification_passed';
  task.review = { unconfirmed: ['The slider autoplay is off'] };
  made.store.save('tasks', task);
  const asked = await call(`/tasks/${id}/chat`, { text: 'needed to check & fix' });
  const last = asked.messages.at(-1);
  assert.match(last.started || '', /Started/);
  assert.doesNotMatch(last.text, /could not answer/);

  // A pasted report is context, not an order: nothing is started and no code changes.
  const before = made.store.get('tasks', id).log.length;
  const pasted = await call(`/tasks/${id}/chat`, { text: 'Modified files\nsrc/pages/Home.jsx: The default import of react-slick resolves to the module object.\nsrc/styles/_agency.scss: Add a scoped reset. Fix it.' });
  assert.equal(pasted.messages.at(-1).started, undefined);
});
