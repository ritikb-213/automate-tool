// A removed project can be restored with its tickets and files; only "Delete forever" erases it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { createStore, newId } from '../server/store.js';

test('remove, restore and delete forever', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-trash-'));
  const folder = path.join(dir, 'site');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'index.html'), '<h1>x</h1>');
  const config = { dataDir: path.join(dir, 'state'), projectsDir: path.join(dir, 'projects'), backupDir: path.join(dir, 'backups'), port: 0, aiModel: 'x', vscodePath: '', allowedOrigins: [], trustProxyHops: 1 };
  const { app, close } = createApp(config, { provider: { name: 't', status: async () => ({ installed: true, signedIn: true }) }, openEditor: async () => {} });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const call = async (url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) } : {});
    const json = await res.json();
    assert.ok(res.ok, `${url} ${JSON.stringify(json)}`);
    return json.data ?? json;
  };
  try {
    const project = await call('/projects', { folder, name: 'Site', aiConsent: true });
    const store = createStore(config.dataDir);
    const task = store.save('tasks', { id: newId(), projectId: project.id, title: 'Fix', status: 'pending', createdAt: new Date().toISOString(), changes: [], pageUrls: [] });

    await call(`/projects/${project.id}/delete`, { approved: true });
    assert.equal((await call('/projects')).length, 0);
    assert.equal(store.get('tasks', task.id), null);
    assert.deepEqual((await call('/deleted-projects')).map((p) => p.name), ['Site']);

    await call(`/deleted-projects/${project.id}/restore`, {});
    assert.equal((await call('/projects'))[0].id, project.id);
    assert.equal(store.get('tasks', task.id).title, 'Fix');
    assert.equal((await call('/deleted-projects')).length, 0);

    await call(`/projects/${project.id}/delete`, { approved: true });
    await call(`/deleted-projects/${project.id}/forever`, { approved: true });
    assert.equal((await call('/projects')).length, 0);
    assert.equal((await call('/deleted-projects')).length, 0);
    assert.equal(store.get('tasks', task.id), null);
    assert.equal(store.get('deletedTasks', task.id), null);
    assert.ok(fs.existsSync(path.join(folder, 'index.html')), 'the folder on the computer is never touched');
  } finally { server.closeAllConnections(); server.close(); await close(); }
});
