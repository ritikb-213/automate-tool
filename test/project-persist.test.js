import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { newDb } from 'pg-mem';
import { createPersistence } from '../server/persist.js';
import { createProjectPersistence } from '../server/persistProjects.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tf-proj-'));
const write = (dir, rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const quiet = { warn() {}, error() {} };

test('project folders survive a wiped disk, encrypted, and removed ones stay removed', async () => {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool();
  const make = async (projectsDir) => {
    const state = createPersistence({ url: 'postgres://x', dataDir: tmp(), secret: 'k', pool, log: quiet });
    const projects = createProjectPersistence({ db: state.db, key: state.key, projectsDir, log: quiet });
    return { projects, res: await projects.restore() };
  };
  const a = tmp();
  const big = crypto.randomBytes(5 * 1024 * 1024); // needs several rows
  write(a, 'u1/p1/index.html', '<h1>client secret page</h1>');
  write(a, 'u1/p1/.git/HEAD', 'ref: refs/heads/main');
  write(a, 'u1/p1/img/big.bin', big);
  write(a, 'u1/p1/node_modules/x/index.js', 'not kept');
  const first = await make(a);
  await first.projects.flush();
  const rows = (await pool.query('SELECT data FROM taskfixer_files')).rows;
  assert.ok(rows.length >= 3 && rows.every((r) => !r.data.includes('secret')));

  const b = tmp();
  const second = await make(b);
  assert.equal(second.res.restored, 1);
  assert.equal(fs.readFileSync(path.join(b, 'u1/p1/index.html'), 'utf8'), '<h1>client secret page</h1>');
  assert.ok(fs.readFileSync(path.join(b, 'u1/p1/img/big.bin')).equals(big));
  assert.ok(fs.existsSync(path.join(b, 'u1/p1/.git/HEAD')));
  assert.equal(fs.existsSync(path.join(b, 'u1/p1/node_modules')), false);

  write(b, 'u1/p1/index.html', '<h1>fixed</h1>');
  await second.projects.flush();
  const c = tmp();
  await make(c);
  assert.equal(fs.readFileSync(path.join(c, 'u1/p1/index.html'), 'utf8'), '<h1>fixed</h1>');

  fs.rmSync(path.join(b, 'u1/p1'), { recursive: true });
  await second.projects.flush();
  assert.equal((await pool.query('SELECT 1 FROM taskfixer_files')).rows.length, 0);
});

// Runs against a real MySQL or MariaDB when TEST_MYSQL_URL is set.
test('MySQL: a project folder is saved and restored', { skip: !process.env.TEST_MYSQL_URL }, async () => {
  const projectsDir = tmp();
  const name = `u${Date.now()}/p1`;
  write(projectsDir, `${name}/a.txt`, 'hello');
  const open = async (dir) => {
    const state = createPersistence({ url: process.env.TEST_MYSQL_URL, dataDir: tmp(), secret: 'k', log: quiet });
    const projects = createProjectPersistence({ db: state.db, key: state.key, projectsDir: dir, log: quiet });
    await projects.restore();
    return { state, projects };
  };
  const a = await open(projectsDir);
  await a.projects.flush();
  write(projectsDir, `${name}/a.txt`, 'changed');
  await a.projects.flush();
  const copy = tmp();
  const b = await open(copy);
  assert.equal(fs.readFileSync(path.join(copy, name, 'a.txt'), 'utf8'), 'changed');
  fs.rmSync(path.join(copy, name), { recursive: true });
  await b.projects.flush();
  await a.state.db.end();
  await b.state.db.end();
});
