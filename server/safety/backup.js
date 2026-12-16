import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveForRestore } from './pathGuard.js';
import { writeFileAtomic } from '../store.js';

export function hashFile(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(1 << 20);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

/**
 * Keeps a copy of only the files that are about to change (no copy of the whole project), so they can
 * be put back. Throws if a copy does not match its original.
 */
export function saveOriginals(projectRoot, dir, planned) {
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  const manifest = { projectRoot, createdAt: new Date().toISOString(), verified: false, files: {} };
  for (const item of planned.filter((p) => p.action === 'modify')) {
    const source = resolveForRestore(projectRoot, item.path);
    const copy = path.join(dir, 'files', item.path);
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(source, copy, fs.constants.COPYFILE_EXCL);
    const hash = hashFile(source);
    if (hashFile(copy) !== hash) throw new Error(`Could not keep a copy of ${item.path}. Nothing was changed.`);
    manifest.files[item.path] = hash;
  }
  manifest.verified = true;
  writeFileAtomic(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  return { dir, fileCount: Object.keys(manifest.files).length, createdAt: manifest.createdAt };
}

export function verifyBackup(dir) {
  const file = path.join(dir, 'manifest.json');
  if (!fs.existsSync(file)) throw new Error('Backup is incomplete (no manifest)');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!manifest.verified) throw new Error('Backup was never verified');
  for (const [rel, hash] of Object.entries(manifest.files)) {
    const copy = path.join(dir, 'files', rel);
    if (!fs.existsSync(copy) || hashFile(copy) !== hash) throw new Error(`Backup is damaged: ${rel}`);
  }
  return manifest;
}

/**
 * Undoes one task: puts its modified files back and removes only the files the task itself created.
 * A file you edited after the task is left alone and reported.
 */
export function restoreTaskChanges(backupDir, projectRoot, changes, { force = false } = {}) {
  const manifest = verifyBackup(backupDir);
  const result = { restored: [], removed: [], conflicts: [] };
  for (const change of changes) {
    const target = resolveForRestore(projectRoot, change.path);
    const current = fs.existsSync(target) ? hashFile(target) : null;
    const original = manifest.files[change.path] ?? null;
    if (current === original) continue;
    if (!force && current !== change.afterHash) {
      result.conflicts.push(change.path);
    } else if (original) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(backupDir, 'files', change.path), target);
      result.restored.push(change.path);
    } else if (change.action === 'create') {
      fs.rmSync(target, { force: true });
      result.removed.push(change.path);
    }
  }
  return result;
}
