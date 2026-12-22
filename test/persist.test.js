import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newDb } from 'pg-mem';
import { createApp } from '../server/app.js';
import { createPersistence, isStateFile } from '../server/persist.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tf-db-'));
const write = (dir, rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const quiet = { warn() {}, error() {} };

test('state files survive a wiped disk, are encrypted in the database, and exclusions stay out', async () => {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool();
  const a = tmp();
  write(a, 'users.json', '[{"id":"1"}]');
  write(a, 'users/u1/settings.json', '{"aiMode":"login"}');
  write(a, 'users/u1/platform-asana.cookies.json', '[{"name":"sid"}]');
  write(a, 'users/u1/claude/.credentials.json', '{"token":"t"}');
  write(a, 'users/u1/tasks/t1.json', '{"id":"t1"}');
  write(a, 'users/u1/platform-asana/Default/Cookies.json', 'chromium profile');
  write(a, 'users/u1/backups/old.json', 'backup');
  write(a, 'users.json.bak', 'copy');
  const first = createPersistence({ url: 'postgres://x', dataDir: a, secret: 'k1', pool, log: quiet });
  await first.restore();
  await first.flush();
  const rows = (await pool.query('SELECT path, data FROM taskfixer_state ORDER BY path')).rows;
  assert.deepEqual(rows.map((r) => r.path).sort(), ['users.json', path.join('users', 'u1', 'claude', '.credentials.json'), path.join('users', 'u1', 'platform-asana.cookies.json'), path.join('users', 'u1', 'settings.json'), path.join('users', 'u1', 'tasks', 't1.json')].sort());
  assert.ok(rows.every((r) => !r.data.includes('token') && !r.data.includes('"id"')), 'stored encrypted');

  // New container: empty disk.
  const b = tmp();
  const second = createPersistence({ url: 'postgres://x', dataDir: b, secret: 'k1', pool, log: quiet });
  const res = await second.restore();
  assert.equal(res.restored, 5);
  assert.equal(fs.readFileSync(path.join(b, 'users.json'), 'utf8'), '[{"id":"1"}]');
  assert.equal(fs.readFileSync(path.join(b, 'users/u1/claude/.credentials.json'), 'utf8'), '{"token":"t"}');
  assert.equal(fs.existsSync(path.join(b, 'users/u1/backups')), false);

  // Deleting a file (account deletion, Claude logout) removes it from the database too.
  fs.rmSync(path.join(b, 'users/u1/claude/.credentials.json'));
  await second.flush();
  assert.equal((await pool.query('SELECT 1 FROM taskfixer_state')).rows.length, 4);

  // A different key cannot read it, and says so instead of loading garbage.
  const c = tmp();
  const wrong = createPersistence({ url: 'postgres://x', dataDir: c, secret: 'other', pool, log: quiet });
  assert.equal((await wrong.restore()).restored, 0);
  assert.equal(fs.existsSync(path.join(c, 'users.json')), false);
});

test('an account created on one server is there after the disk is wiped and the app restarts', async () => {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool();
  const prev = process.env.HOST;
  process.env.HOST = '0.0.0.0';
  const mk = async () => {
    const dir = tmp();
    const config = { dataDir: path.join(dir, 'state'), projectsDir: path.join(dir, 'projects'), backupDir: path.join(dir, 'backups'), port: 0, aiModel: 'x', vscodePath: '', allowedOrigins: [], trustProxyHops: 1 };
    const persistence = createPersistence({ url: 'postgres://x', dataDir: config.dataDir, secret: 's', pool, log: quiet });
    await persistence.restore();
    const { app, close } = createApp(config, { externalStorage: true, provider: { name: 't', status: async () => ({ installed: true, signedIn: true }) }, signInBrowser: async () => {} });
    const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    return { base: `http://127.0.0.1:${server.address().port}`, persistence, stop: async () => { await persistence.stop(); server.close(); await close(); } };
  };
  const post = (base, url, body) => fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => ({})) }));
  try {
    let s = await mk();
    assert.equal((await post(s.base, '/api/auth/register', { email: 'kim@example.com', password: 'Str0ng-pass!' })).status, 200);
    await s.stop(); // what a redeploy does: flush, then the disk disappears
    s = await mk();
    const login = await post(s.base, '/api/auth/login', { identifier: 'kim@example.com', password: 'Str0ng-pass!' });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const me = await fetch(`${s.base}/api/auth/me`).then((r) => r.json());
    assert.equal(me.storageWarning, '', 'no warning when the database keeps the data');
    await s.stop();
  } finally { process.env.HOST = prev; if (prev === undefined) delete process.env.HOST; }
});

test('only small state files are kept; browser profiles and pictures are not', () => {
  assert.equal(isStateFile('users.json'), true);
  assert.equal(isStateFile(path.join('users', 'a', 'platform-x', 'Default', 'Cookies.json')), false);
  assert.equal(isStateFile(path.join('users', 'a', 'screenshots', 'a.json')), false);
  assert.equal(isStateFile(path.join('users', 'a', 'claude', 'history.json')), false);
});

// Runs against a real MySQL or MariaDB when TEST_MYSQL_URL is set, e.g. mysql://user:pass@127.0.0.1:3306/db
test('MySQL: files are saved encrypted, restored on an empty disk, and deletions follow', { skip: !process.env.TEST_MYSQL_URL }, async () => {
  const url = process.env.TEST_MYSQL_URL;
  const a = tmp();
  write(a, 'users.json', '[{"id":"é✓"}]');
  write(a, 'users/u1/claude/.credentials.json', '{"token":"secret-token"}');
  write(a, 'users/u1/platform-asana.cookies.json', '[{"name":"sid"}]');
  const one = createPersistence({ url, dataDir: a, secret: 'k', log: quiet });
  assert.equal(one.kind, 'mysql');
  await one.restore();
  await one.flush();
  fs.writeFileSync(path.join(a, 'users.json'), '[{"id":"changed"}]');
  await one.flush();
  assert.equal(await one.count(), 3);
  await one.stop();

  const b = tmp();
  const two = createPersistence({ url, dataDir: b, secret: 'k', log: quiet });
  assert.equal((await two.restore()).restored, 3);
  assert.equal(fs.readFileSync(path.join(b, 'users.json'), 'utf8'), '[{"id":"changed"}]');
  fs.rmSync(path.join(b, 'users/u1/claude/.credentials.json'));
  await two.flush();
  assert.equal(await two.count(), 2);
  await two.stop();

  const c = tmp();
  const wrong = createPersistence({ url, dataDir: c, secret: 'other', log: quiet });
  assert.equal((await wrong.restore()).restored, 0);
  await wrong.stop();
});
