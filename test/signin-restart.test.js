import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createBrowser } from '../server/browser/capture.js';

test('a site sign-in kept in cookies or local storage survives the server losing its browser', async (t) => {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    if (req.url === '/login') res.setHeader('set-cookie', 'sid=abc; Path=/; HttpOnly');
    res.end(`<!doctype html><body><p>cookie:${/sid=abc/.test(req.headers.cookie || '')}</p><p id="s"></p><script>
      if (location.pathname === '/login') localStorage.setItem('token', 'xyz');
      document.getElementById('s').textContent = 'storage:' + (localStorage.getItem('token') === 'xyz');
    </script>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-restart-'));
  const options = { profileName: 'platform-x', remoteSignIn: true };
  const browsers = [];
  const make = () => { const b = createBrowser(dir, options); browsers.push(b); return b; };
  t.after(async () => { for (const b of browsers) await b.close?.(); server.close(); });
  /** A restart: the browser closes and its profile is gone; only the state file is left. */
  const restart = async (b) => { await b.close(); fs.rmSync(path.join(dir, 'platform-x'), { recursive: true, force: true }); return make(); };

  let browser = make();
  await browser.readUrl(`${site}/login`, { quick: true });
  for (let i = 0; i < 2; i++) {
    browser = await restart(browser);
    const page = await browser.readUrl(`${site}/app`, { quick: true });
    assert.match(page.text, /cookie:true/);
    assert.match(page.text, /storage:true/);
  }
});
