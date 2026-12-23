// Many people on a small server: a browser that is not in use is closed, and its sign-in comes back when needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createBrowser } from '../server/browser/capture.js';

test('idle browsers are closed and keep their sign-in', { timeout: 90_000 }, async (t) => {
  process.env.BROWSER_IDLE_MS = '700';
  const site = http.createServer((req, res) => {
    if (req.url === '/login') res.setHeader('set-cookie', 'sid=1; Path=/; HttpOnly');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(/sid=1/.test(req.headers.cookie || '') ? { user: {} } : null));
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const dirs = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'tf-idle-')));
  const [a, b] = dirs.map((d) => createBrowser(d, { profileName: 'platform-test', remoteSignIn: true }));
  t.after(async () => { delete process.env.BROWSER_IDLE_MS; await a.close(); await b.close(); site.closeAllConnections(); site.close(); dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })); });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  await a.sessionState(`${origin}/login`);
  assert.equal(a.isOpen(), true);
  await wait(2500);
  assert.equal(a.isOpen(), false, 'closed after sitting idle');
  assert.equal(await a.sessionState(`${origin}/me`), 'signed_in', 'sign-in kept');

  await b.sessionState(`${origin}/me`);
  await wait(300);
  assert.equal(a.isOpen(), false, 'a second browser opening closes the waiting one');
  const many = await Promise.all([a.sessionState(`${origin}/me`), b.sessionState(`${origin}/me`), a.sessionState(`${origin}/me`)]);
  assert.deepEqual(many, ['signed_in', 'signed_out', 'signed_in']);
});
