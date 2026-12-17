import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server/app.js';
import { loadConfig, desktopDir } from '../server/config.js';

test('opens with no login, and still refuses other websites', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-open-'));
  const { app, close } = createApp(loadConfig({ TASKFIXER_DATA_DIR: data }), { provider: { name: 'x', status: async () => ({ installed: true, signedIn: false }) } });
  const server = await new Promise((r) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => r(s)); });
  t.after(async () => { await close(); server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${url}/api/state`)).status, 200);
  assert.equal((await fetch(`${url}/api/projects`)).status, 200);
  assert.equal((await fetch(`${url}/api/state`, { headers: { origin: 'https://example.com' } })).status, 403);
  assert.equal((await fetch(`${url}/api/claude/disconnect`, { method: 'POST' })).status, 403);
});

test('backups go to the Desktop, also when Windows keeps it in OneDrive', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-home-'));
  fs.mkdirSync(path.join(home, 'Desktop'));
  assert.equal(desktopDir({}, home), path.join(home, 'Desktop'));
  fs.mkdirSync(path.join(home, 'OneDrive', 'Desktop'), { recursive: true });
  assert.equal(desktopDir({ OneDrive: path.join(home, 'OneDrive') }, home), path.join(home, 'OneDrive', 'Desktop'));
  assert.match(loadConfig().backupDir, /Desktop[\\/]TaskFixer Backups$/);
  fs.rmSync(home, { recursive: true, force: true });
});
