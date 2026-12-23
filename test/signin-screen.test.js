// The online sign-in screen: starts on the login page and closes by itself once the site says who is signed in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createBrowser } from '../server/browser/capture.js';

test('the sign-in screen finishes by itself after sign-in', { timeout: 90_000 }, async (t) => {
  let signedIn = false;
  const site = http.createServer((req, res) => {
    if (req.url === '/api/auth/get-session') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(signedIn ? { user: {}, session: {} } : null));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<input type="password">');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-screen-'));
  const browser = createBrowser(dir, { profileName: 'platform-test', remoteSignIn: true });
  t.after(async () => { await browser.close(); site.closeAllConnections(); site.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const stop = new AbortController();
  let done = false;
  const screen = browser.openSignIn(`${origin}/login`, stop.signal, undefined, { sessionUrl: `${origin}/api/auth/get-session`, every: 200 }).then((r) => { done = true; return r; });
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(done, false, 'stays open while signed out');
  signedIn = true;
  assert.deepEqual(await screen, { google: false });
});
