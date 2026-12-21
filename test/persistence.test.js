import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';
import { createBrowser } from '../server/browser/capture.js';
import { checkStorage } from '../server/storage.js';

const CHROME = process.env.TASKFIXER_CHROMIUM || '/usr/bin/google-chrome';

async function boot(dir) {
  const prev = process.env.HOST;
  process.env.HOST = '0.0.0.0';
  const config = { dataDir: path.join(dir, 'state'), projectsDir: path.join(dir, 'projects'), backupDir: path.join(dir, 'backups'), port: 0, aiModel: 'x', vscodePath: '', allowedOrigins: [], trustProxyHops: 1 };
  const { app, close } = createApp(config, { provider: { name: 'test', status: async () => ({ installed: true, signedIn: true }) }, signInBrowser: async () => {} });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const stop = async () => { server.close(); await close(); process.env.HOST = prev; if (prev === undefined) delete process.env.HOST; };
  return { base: `http://127.0.0.1:${server.address().port}`, stop };
}
const call = async (base, url, body) => {
  const res = await fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('tf_session=') && c !== 'tf_session=') || '' };
};

test('an account made before a restart can sign in after it, and errors say what is wrong', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-persist-'));
  let t = await boot(dir);
  const empty = await call(t.base, '/api/auth/login', { identifier: 'zoe@example.com', password: 'Str0ng-pass!' });
  assert.equal(empty.status, 401);
  assert.equal(empty.json.code, 'no_account');
  assert.match(empty.json.error, /no saved accounts/i);
  assert.equal((await call(t.base, '/api/auth/register', { email: 'Zoe@Example.com ', password: 'Str0ng-pass!' })).status, 200);
  await t.stop();

  t = await boot(dir);
  const ok = await call(t.base, '/api/auth/login', { identifier: ' ZOE@example.com', password: 'Str0ng-pass!' });
  assert.equal(ok.status, 200);
  assert.ok(ok.cookie);
  const me = await fetch(`${t.base}/api/auth/me`, { headers: { cookie: ok.cookie } }).then((r) => r.json());
  assert.equal(me.user.email, 'zoe@example.com');
  const wrong = await call(t.base, '/api/auth/login', { identifier: 'zoe@example.com', password: 'Nope-nope-1' });
  assert.equal(wrong.json.code, 'bad_password');
  assert.match(wrong.json.error, /password is not correct/i);
  const other = await call(t.base, '/api/auth/login', { identifier: 'who@example.com', password: 'Str0ng-pass!' });
  assert.equal(other.json.code, 'no_account');
  assert.match(other.json.error, /No account was found/);
  await t.stop();
});

test('a damaged accounts file is never read as "no accounts" and never overwritten', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-persist-'));
  let t = await boot(dir);
  await call(t.base, '/api/auth/register', { email: 'amy@example.com', password: 'Str0ng-pass!' });
  await call(t.base, '/api/auth/register', { email: 'bo@example.com', password: 'Str0ng-pass!' });
  await t.stop();
  const file = path.join(dir, 'state', 'users.json');
  assert.ok(fs.existsSync(`${file}.bak`), 'a previous copy is kept');
  fs.writeFileSync(file, '{"broken');
  t = await boot(dir);
  // The previous copy still holds Amy, so she can sign in, and nothing was wiped.
  assert.equal((await call(t.base, '/api/auth/login', { identifier: 'amy@example.com', password: 'Str0ng-pass!' })).status, 200);
  // With both copies unreadable the server refuses instead of starting from an empty list.
  fs.writeFileSync(file, '{"broken');
  fs.writeFileSync(`${file}.bak`, 'also broken');
  const res = await call(t.base, '/api/auth/register', { email: 'cy@example.com', password: 'Str0ng-pass!' });
  assert.equal(res.status, 503);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"broken', 'the damaged file was left alone for repair');
  await t.stop();
});

test('storage check marks a data folder on the container disk as not persistent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-store-'));
  const local = checkStorage(dir, { hosted: false });
  assert.equal(local.warning, '');
  const hosted = checkStorage(dir, { hosted: true });
  assert.equal(hosted.persistent, fs.statSync(dir).dev !== fs.statSync('/').dev);
  if (hosted.persistent === false) assert.match(hosted.warning, /persistent disk/);
  assert.equal(checkStorage(dir, { hosted: true }).firstBoot, false);
});

test('a platform sign-in that uses a session cookie survives the server browser closing', async () => {
  // A site that shows its login form unless a cookie with no expiry date is present.
  const site = http.createServer((req, res) => {
    const signedIn = /sid=ok/.test(req.headers.cookie || '');
    res.setHeader('content-type', 'text/html');
    if (req.url === '/signin') { res.setHeader('set-cookie', 'sid=ok; Path=/; HttpOnly'); return res.end('<h1>signed in</h1>'); }
    res.end(signedIn ? '<h1>Your tasks</h1>' : '<form><input type="password"></form>');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${site.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-cookie-'));
  const make = () => createBrowser(dir, { profileName: 'platform-asana', remoteSignIn: true, executablePath: CHROME });
  try {
    let b = make();
    assert.equal((await b.readUrl(url, { quick: true })).needsSignIn, true, 'logged out at first');
    await b.readUrl(`${url}signin`, { quick: true });
    assert.equal((await b.readUrl(url, { quick: true })).needsSignIn, false, 'signed in now');
    await b.close();
    b = make();
    assert.equal((await b.readUrl(url, { quick: true })).needsSignIn, false, 'still signed in after the browser restarted');
    await b.close();
    assert.ok(fs.existsSync(path.join(dir, 'platform-asana.cookies.json')));
  } finally { site.close(); }
});

test('a hidden password box on a signed-in page does not count as a login page', async () => {
  const site = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<h1>Board</h1><input type="password" style="display:none">'); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-hidden-'));
  const b = createBrowser(dir, { profileName: 'platform-x', remoteSignIn: true, executablePath: CHROME });
  try { assert.equal((await b.readUrl(`http://127.0.0.1:${site.address().port}/`, { quick: true })).needsSignIn, false); } finally { await b.close(); site.close(); }
});
