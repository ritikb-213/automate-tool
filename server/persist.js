import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import mysql from 'mysql2/promise';

const MAX_FILE = 2 * 1024 * 1024;
// Browser profiles, git clones, backups and pictures are large and can be rebuilt; the small state files cannot.
const SKIP_DIRS = new Set(['backups', 'projects', 'node_modules', 'screenshots', 'reads', 'downloads', 'browser-profile', 'cache', 'Cache', 'Code Cache', 'GPUCache']);

/** Which files under the data folder are state worth keeping: JSON records, cookie files and Claude's own login files. */
export function isStateFile(rel) {
  const parts = rel.split(path.sep);
  const name = parts[parts.length - 1];
  if (name.endsWith('.tmp') || name.endsWith('.bak')) return false;
  if (parts.slice(0, -1).some((p) => SKIP_DIRS.has(p) || p.startsWith('platform-'))) return false;
  const inClaude = parts.length >= 2 && parts[parts.length - 2] === 'claude';
  if (inClaude) return name === '.claude.json' || name === '.credentials.json';
  return name.endsWith('.json') || name === '.storage-id';
}

function keyFrom(secret) { return crypto.scryptSync(String(secret), 'taskfixer-state-v1', 32); }
export function seal(key, buffer) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(buffer), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function open(key, text) {
  const raw = Buffer.from(text, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
}

function walk(dir, base = dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('platform-')) walk(full, base, out); } else if (e.isFile()) {
      const rel = path.relative(base, full);
      if (isStateFile(rel)) out.push(rel);
    }
  }
  return out;
}

/** The newest complete copy of each saved project; a half-written one is ignored. */
function newest(rows) {
  const best = new Map();
  for (const r of rows) {
    if (Number(r.n) !== Number(r.parts)) continue;
    const row = { name: r.name, gen: Number(r.gen), parts: Number(r.parts) };
    if (!best.has(row.name) || best.get(row.name).gen < row.gen) best.set(row.name, row);
  }
  return [...best.values()];
}

/** The two kinds of database differ only in how they connect and spell four statements. */
function openDatabase(url, pool) {
  const isMysql = /^mysql(2)?:/i.test(url || '') || pool?.dialect === 'mysql';
  if (isMysql) {
    let db = pool;
    if (!db) {
      const u = new URL(url);
      const ssl = u.searchParams.get('ssl');
      const local = ['localhost', '127.0.0.1'].includes(u.hostname);
      db = mysql.createPool({
        host: u.hostname, port: Number(u.port) || 3306, user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
        database: u.pathname.replace(/^\//, ''), connectionLimit: 2, connectTimeout: 10_000, charset: 'utf8mb4', timezone: 'Z',
        ssl: ssl === 'false' || local ? undefined : { minVersion: 'TLSv1.2', rejectUnauthorized: ssl !== 'skip-verify' },
      });
    }
    return {
      kind: 'mysql',
      end: () => db.end(),
      ensure: async () => { await db.query('CREATE TABLE IF NOT EXISTS taskfixer_state (path VARCHAR(500) NOT NULL PRIMARY KEY, data MEDIUMTEXT NOT NULL, updated TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) CHARACTER SET utf8mb4'); },
      all: async () => (await db.query('SELECT path, data, updated FROM taskfixer_state'))[0],
      upsert: (rel, data) => db.query('INSERT INTO taskfixer_state (path, data, updated) VALUES (?, ?, CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE data = VALUES(data), updated = CURRENT_TIMESTAMP', [rel, data]),
      remove: (rel) => db.query('DELETE FROM taskfixer_state WHERE path = ?', [rel]),
      count: async () => (await db.query('SELECT COUNT(*) AS n FROM taskfixer_state'))[0][0].n,
      ensureFiles: () => db.query('CREATE TABLE IF NOT EXISTS taskfixer_files (name VARCHAR(200) NOT NULL, gen BIGINT NOT NULL, part INT NOT NULL, parts INT NOT NULL, data MEDIUMTEXT NOT NULL, PRIMARY KEY (name, gen, part)) CHARACTER SET utf8mb4'),
      fileList: async () => newest((await db.query('SELECT name, gen, parts, COUNT(*) AS n FROM taskfixer_files GROUP BY name, gen, parts'))[0]),
      getPart: async (name, gen, part) => (await db.query('SELECT data FROM taskfixer_files WHERE name = ? AND gen = ? AND part = ?', [name, gen, part]))[0][0].data,
      putPart: (name, gen, part, parts, data) => db.query('INSERT INTO taskfixer_files (name, gen, part, parts, data) VALUES (?, ?, ?, ?, ?)', [name, gen, part, parts, data]),
      dropFiles: (name, keep) => db.query('DELETE FROM taskfixer_files WHERE name = ? AND gen <> ?', [name, keep]),
    };
  }
  const local = /@(localhost|127\.0\.0\.1)(:|\/|$)/.test(url || '') || /sslmode=disable/.test(url || '');
  const db = pool || new pg.Pool({ connectionString: url, max: 2, ssl: local ? false : { rejectUnauthorized: false }, connectionTimeoutMillis: 10_000 });
  return {
    kind: 'postgres',
    end: () => db.end?.(),
    ensure: async () => {
      await db.query('CREATE TABLE IF NOT EXISTS taskfixer_state (path TEXT, data TEXT, updated TIMESTAMPTZ)');
      await db.query('CREATE UNIQUE INDEX IF NOT EXISTS taskfixer_state_path ON taskfixer_state (path)');
    },
    all: async () => (await db.query('SELECT path, data, updated FROM taskfixer_state')).rows,
    upsert: (rel, data) => db.query('INSERT INTO taskfixer_state (path, data, updated) VALUES ($1, $2, now()) ON CONFLICT (path) DO UPDATE SET data = EXCLUDED.data, updated = now()', [rel, data]),
    remove: (rel) => db.query('DELETE FROM taskfixer_state WHERE path = $1', [rel]),
    count: async () => Number((await db.query('SELECT COUNT(*) AS n FROM taskfixer_state')).rows[0].n),
    ensureFiles: () => db.query('CREATE TABLE IF NOT EXISTS taskfixer_files (name TEXT, gen BIGINT, part INT, parts INT, data TEXT)'),
    fileList: async () => newest((await db.query('SELECT name, gen, parts, COUNT(*) AS n FROM taskfixer_files GROUP BY name, gen, parts')).rows),
    getPart: async (name, gen, part) => (await db.query('SELECT data FROM taskfixer_files WHERE name = $1 AND gen = $2 AND part = $3', [name, gen, part])).rows[0].data,
    putPart: (name, gen, part, parts, data) => db.query('INSERT INTO taskfixer_files (name, gen, part, parts, data) VALUES ($1, $2, $3, $4, $5)', [name, gen, part, parts, data]),
    dropFiles: (name, keep) => db.query('DELETE FROM taskfixer_files WHERE name = $1 AND gen <> $2', [name, keep]),
  };
}

/**
 * Keeps the data folder's state files in a MySQL or PostgreSQL database, so a server whose disk is erased on every restart
 * still has its accounts, settings and platform sign-ins. The files stay the working copy; the database is the safe copy.
 * Contents are encrypted before they leave the server.
 */
export function createPersistence({ url, dataDir, secret, pool, log = console }) {
  const db = openDatabase(url, pool);
  const key = keyFrom(secret || url);
  const seen = new Map();
  let timer = null;
  let busy = Promise.resolve();

  const stamp = (file) => { const s = fs.statSync(file); return `${s.mtimeMs}:${s.size}`; };

  async function restore() {
    await db.ensure();
    const rows = await db.all();
    let restored = 0;
    for (const row of rows) {
      const rel = path.normalize(row.path);
      if (rel.startsWith('..') || path.isAbsolute(rel) || !isStateFile(rel)) continue;
      const file = path.join(dataDir, rel);
      let data;
      try { data = open(key, row.data); } catch { log.warn?.(`State file ${rel} in the database could not be decrypted (different key?). Skipped.`); continue; }
      // A local copy that is newer than the database (the disk survived) wins.
      if (fs.existsSync(file) && fs.statSync(file).mtimeMs >= new Date(row.updated).getTime()) { seen.set(rel, stamp(file)); continue; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data, { mode: 0o600 });
      seen.set(rel, stamp(file));
      restored += 1;
    }
    return { restored, total: rows.length };
  }

  async function push() {
    const now = new Set(walk(dataDir));
    for (const rel of now) {
      const file = path.join(dataDir, rel);
      let s;
      try { s = fs.statSync(file); } catch { continue; }
      if (s.size > MAX_FILE || seen.get(rel) === `${s.mtimeMs}:${s.size}`) continue;
      const data = fs.readFileSync(file);
      await db.upsert(rel, seal(key, data));
      seen.set(rel, `${s.mtimeMs}:${s.size}`);
    }
    for (const rel of [...seen.keys()]) {
      if (!now.has(rel) && !fs.existsSync(path.join(dataDir, rel))) {
        await db.remove(rel);
        seen.delete(rel);
      }
    }
  }

  const flush = () => { busy = busy.then(push).catch((err) => log.error?.(`Saving state to the database failed: ${err.message}`)); return busy; };

  return {
    restore,
    flush,
    db,
    key,
    count: () => db.count(),
    kind: db.kind,
    start(every = 4000) {
      timer = setInterval(flush, every);
      timer.unref();
    },
    async stop() { clearInterval(timer); await flush(); await Promise.resolve(db.end()).catch(() => {}); },
  };
}
