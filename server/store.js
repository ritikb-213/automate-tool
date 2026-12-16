import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const newId = () => crypto.randomBytes(8).toString('hex');
const ID_RE = /^[a-f0-9]{16}$/;

export function writeFileAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${newId()}.tmp`;
  fs.writeFileSync(tmp, data);
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      // Antivirus or sync clients can hold the target briefly on Windows.
      if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * (attempt + 1));
    }
  }
}

export function createStore(dataDir) {
  const dirOf = (kind) => path.join(dataDir, kind);
  const fileOf = (kind, id) => {
    if (!ID_RE.test(id)) throw new Error('Invalid id');
    return path.join(dirOf(kind), `${id}.json`);
  };
  return {
    dataDir,
    get(kind, id) {
      const file = fileOf(kind, id);
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    },
    save(kind, record) {
      record.updatedAt = new Date().toISOString();
      writeFileAtomic(fileOf(kind, record.id), JSON.stringify(record, null, 2));
      return record;
    },
    remove(kind, id) {
      fs.rmSync(fileOf(kind, id), { force: true });
    },
    list(kind) {
      const dir = dirOf(kind);
      if (!fs.existsSync(dir)) return [];
      return fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
  };
}
