import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';

function startMockSites() {
  let opusSignedIn = false;
  let asanaSignedIn = false;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/api/auth/get-session') {
      res.setHeader('content-type', 'application/json');
      if (opusSignedIn) {
        res.statusCode = 200;
        res.end(JSON.stringify({ user: { id: 'u1', email: 'dev@example.com' }, session: { id: 's1' } }));
      } else {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: 'unauthorized' }));
      }
      return;
    }
    res.setHeader('content-type', 'text/html');
    if (url.pathname === '/opus-home') {
      res.end('<!doctype html><body><a href="/login">Log in</a><p>Opus marketing home</p></body>');
      return;
    }
    if (url.pathname === '/asana-app') {
      if (!asanaSignedIn) {
        res.statusCode = 302;
        res.setHeader('location', '/login');
        res.end();
        return;
      }
      res.end('<!doctype html><body><p>My Tasks - Fix button</p><button>Log out</button></body>');
      return;
    }
    if (url.pathname === '/login') {
      res.end('<!doctype html><body><input type="password" /></body>');
      return;
    }
    res.end('<!doctype html><body>ok</body>');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const origin = `http://127.0.0.1:${server.address().port}`;
      resolve({
        origin,
        setOpus: (v) => { opusSignedIn = v; },
        setAsana: (v) => { asanaSignedIn = v; },
        close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
      });
    });
  });
}

test('OpusMaker session API and Asana page auth are checked independently and return fresh status on check', async (t) => {
  const sites = await startMockSites();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-sess-check-'));
  const prevHost = process.env.HOST;
  delete process.env.HOST;

  const { app, close } = createApp(
    { dataDir: path.join(dir, 'data'), projectsDir: path.join(dir, 'proj'), backupDir: path.join(dir, 'bak'), port: 0, aiModel: 'x', vscodePath: '' },
    {
      provider: { name: 'test', status: async () => ({ installed: true, signedIn: false }) },
      gemini: { name: 'G', configured: () => true, models: ['m'], complete: async () => '{"tasks":[]}' },
      signInBrowser: null,
      connectSites: { opusmaker: { origin: sites.origin, session: '/api/auth/get-session' } },
    },
  );
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await close();
    await sites.close();
    if (prevHost !== undefined) process.env.HOST = prevHost;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const post = async (route, body) => {
    const res = await fetch(`${base}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-taskfixer': '1' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };

  // 1. Both start signed out
  const opusOut = await post('/api/platforms/opusmaker/check', { url: `${sites.origin}/opus-home` });
  assert.equal(opusOut.status, 200);
  assert.equal(opusOut.json.connected, false);
  assert.match(opusOut.json.error, /no longer valid|asks you to sign in/i);

  const asanaOut = await post('/api/platforms/asana/check', { url: `${sites.origin}/asana-app` });
  assert.equal(asanaOut.status, 200);
  assert.equal(asanaOut.json.connected, false);
  assert.match(asanaOut.json.detail, /password box|sign-in/i);

  // 2. OpusMaker becomes signed in; Asana stays signed out (independent!)
  sites.setOpus(true);
  await post('/api/platforms/opusmaker/address', { url: `${sites.origin}/opus-home` });
  const opusIn = await post('/api/platforms/opusmaker/check', { url: `${sites.origin}/opus-home` });
  assert.equal(opusIn.json.connected, true);
  assert.equal(opusIn.json.error, '');

  const asanaStillOut = await post('/api/platforms/asana/check', { url: `${sites.origin}/asana-app` });
  assert.equal(asanaStillOut.json.connected, false);

  // 3. Asana becomes signed in; both stay connected independently
  sites.setAsana(true);
  const asanaIn = await post('/api/platforms/asana/check', { url: `${sites.origin}/asana-app` });
  assert.equal(asanaIn.json.connected, true);
  assert.equal(asanaIn.json.error, '');

  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.platforms.find((p) => p.key === 'opusmaker').connected, true);
  assert.equal(state.platforms.find((p) => p.key === 'asana').connected, true);
});
