import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { seal, open } from './persist.js';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
// Rebuilt by the package manager or the build, so never worth storing.
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', '.next', '.cache', 'coverage', 'vendor']);
/** The free server has 512 MB of memory, so very large projects are not saved. */
export const MAX_PROJECT = 40 * 1024 * 1024;
// Small rows: TiDB refuses a single row of more than about 6 MB.
const PART = 2 * 1024 * 1024;

/** The files of one project folder with what tells a change apart. Links are never followed. */
function list(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.has(e.name)) list(full, base, out); } else if (e.isFile()) {
      const s = fs.statSync(full);
      out.push({ p: path.relative(base, full).split(path.sep).join('/'), s: s.size, m: s.mode & 0o777, t: s.mtimeMs });
    }
  }
  return out;
}
const signature = (files) => `${files.length}:${files.reduce((n, f) => n + f.s, 0)}:${files.reduce((n, f) => Math.max(n, f.t), 0)}:${files.map((f) => f.p).join('|')}`;

async function pack(dir, files) {
  const bodies = files.map((f) => fs.readFileSync(path.join(dir, f.p)));
  const head = Buffer.from(JSON.stringify(files.map((f, i) => ({ p: f.p, s: bodies[i].length, m: f.m }))));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(head.length);
  return gzip(Buffer.concat([size, head, ...bodies]));
}

async function unpack(data, dir) {
  const raw = await gunzip(data);
  const headEnd = 4 + raw.readUInt32BE(0);
  let at = headEnd;
  for (const f of JSON.parse(raw.subarray(4, headEnd).toString('utf8'))) {
    const full = path.resolve(dir, f.p);
    if (!full.startsWith(path.resolve(dir) + path.sep)) throw new Error('unsafe path in saved project');
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, raw.subarray(at, at + f.s), { mode: f.m });
    at += f.s;
  }
}

/** Every project folder is <projects>/<user>/<project>. */
function folders(root) {
  const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
  return dirs(root).flatMap((user) => dirs(path.join(root, user)).map((id) => `${user}/${id}`));
}

/**
 * Keeps the project folders, encrypted, in the same database as the accounts, so a restart does not lose them.
 * A project is saved whole whenever anything in it changed.
 */
export function createProjectPersistence({ db, key, projectsDir, log = console }) {
  const seen = new Map();
  let busy = Promise.resolve();

  async function restore() {
    await db.ensureFiles();
    let restored = 0;
    for (const { name, gen, parts } of await db.fileList()) {
      if (!/^[\w-]+\/[\w-]+$/.test(name)) continue;
      const dir = path.join(projectsDir, name);
      // The disk survived: keep what is there.
      if (fs.existsSync(dir)) { seen.set(name, ''); continue; }
      try {
        const chunks = [];
        for (let i = 0; i < parts; i += 1) chunks.push(open(key, await db.getPart(name, gen, i)));
        await unpack(Buffer.concat(chunks), dir);
        seen.set(name, signature(list(dir)));
        restored += 1;
      } catch (err) {
        fs.rmSync(dir, { recursive: true, force: true });
        log.warn?.(`Project ${name} could not be restored: ${err.message}`);
      }
    }
    return { restored };
  }

  async function push() {
    const now = folders(projectsDir);
    for (const name of now) {
      const dir = path.join(projectsDir, name);
      let files;
      try { files = list(dir); } catch { continue; }
      const sig = signature(files);
      if (!files.length || seen.get(name) === sig) continue;
      if (files.reduce((n, f) => n + f.s, 0) > MAX_PROJECT) {
        log.warn?.(`Project ${name} is over ${MAX_PROJECT / 1048576} MB, so it is not saved to the database.`);
        seen.set(name, sig);
        continue;
      }
      // A new generation is written completely before the old one is removed.
      const data = await pack(dir, files);
      const gen = Date.now();
      const parts = Math.ceil(data.length / PART);
      for (let i = 0; i < parts; i += 1) await db.putPart(name, gen, i, parts, seal(key, data.subarray(i * PART, (i + 1) * PART)));
      await db.dropFiles(name, gen);
      seen.set(name, sig);
    }
    // Only a folder this server has had can be removed from the database.
    for (const name of [...seen.keys()]) {
      if (!fs.existsSync(path.join(projectsDir, name))) {
        await db.dropFiles(name, 0);
        seen.delete(name);
      }
    }
  }

  const flush = () => { busy = busy.then(push).catch((err) => log.error?.(`Saving projects to the database failed: ${err.message}`)); return busy; };
  return { restore, flush };
}
