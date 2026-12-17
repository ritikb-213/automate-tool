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

test('pairs the configured hosted origin once and requires its token for the local API', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-companion-'));
  const origin = 'https://taskfixer.example';
  const config = loadConfig({ TASKFIXER_DATA_DIR: data, TASKFIXER_WEB_ORIGIN: origin });
  const created = createApp(config, {
    companionCode: 'pairing-code-for-test',
    provider: { name: 'x', status: async () => ({ installed: true, signedIn: false }) },
  });
  const server = await new Promise((resolve) => {
    const listening = http.createServer(created.app).listen(0, '127.0.0.1', () => resolve(listening));
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await created.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(data, { recursive: true, force: true });
  });

  const preflight = await fetch(`${url}/api/state`, {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type,x-taskfixer',
      'access-control-request-private-network': 'true',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');

  const pairing = await fetch(`${url}/api/companion/pair`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'x-taskfixer': '1' },
    body: JSON.stringify({ code: created.companionCode }),
  });
  assert.equal(pairing.status, 200);
  const { token } = await pairing.json();
  assert.ok(token);
  assert.equal((await fetch(`${url}/api/companion/pair`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'x-taskfixer': '1' },
    body: JSON.stringify({ code: created.companionCode }),
  })).status, 400, 'pairing code is single-use');

  assert.equal((await fetch(`${url}/api/state`, { headers: { origin } })).status, 403);
  assert.equal((await fetch(`${url}/api/state`, {
    headers: { origin, authorization: `Bearer ${token}` },
  })).status, 200);
  assert.equal((await fetch(`${url}/api/state`, {
    headers: { origin: 'https://untrusted.example', authorization: `Bearer ${token}` },
  })).status, 403);
  assert.equal((await fetch(`${url}/api/companion/unpair`, {
    method: 'POST',
    headers: { origin, authorization: `Bearer ${token}`, 'x-taskfixer': '1', 'content-type': 'application/json' },
    body: '{}',
  })).status, 200);
  assert.equal((await fetch(`${url}/api/state`, {
    headers: { origin, authorization: `Bearer ${token}` },
  })).status, 403, 'unpairing revokes the browser token');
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
