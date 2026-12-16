import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

export function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** Normalises a project-relative path and rejects every form that could escape or alias another file. */
export function normalizeRel(rel) {
  if (typeof rel !== 'string' || !rel.trim() || rel.includes('\0')) throw new Error('Invalid path');
  const unified = rel.replace(/\\/g, '/');
  if (unified.startsWith('/') || /^[a-z]:/i.test(unified)) throw new Error(`Absolute path refused: ${rel}`);
  const parts = unified.split('/').filter((p) => p && p !== '.');
  for (const p of parts) {
    // ":" = alternate data streams; trailing dot/space and ~1 short names alias other files on Windows.
    if (p === '..' || p.includes(':') || /[. ]$/.test(p) || /~\d/.test(p) || RESERVED.test(p)) {
      throw new Error(`Unsafe path refused: ${rel}`);
    }
  }
  if (!parts.length) throw new Error('Invalid path');
  return parts.join('/');
}

/** Returns the absolute path for rel, guaranteed to stay inside root even through links. */
export function resolveInside(root, rel) {
  const clean = normalizeRel(rel);
  const realRoot = fs.realpathSync.native(root);
  const target = path.join(realRoot, clean);
  let probe = target;
  while (!fs.existsSync(probe)) {
    const stat = fs.lstatSync(probe, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error(`Broken link refused: ${rel}`);
    probe = path.dirname(probe);
  }
  if (!isInside(realRoot, fs.realpathSync.native(probe))) throw new Error(`Path leaves the project: ${rel}`);
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) throw new Error(`Linked file refused: ${rel}`);
  return target;
}

/** For paths recorded in a backup manifest: containment and link checks, without the filename rules for AI input. */
export function resolveForRestore(root, rel) {
  const realRoot = fs.realpathSync.native(root);
  const target = path.resolve(realRoot, rel);
  if (target === realRoot || !isInside(realRoot, target)) throw new Error(`Path leaves the project: ${rel}`);
  if (!isInside(realRoot, canonical(target))) throw new Error(`Path leaves the project: ${rel}`);
  if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Linked file refused: ${rel}`);
  return target;
}

/** Real path of the nearest existing ancestor plus the rest (expands Windows short names consistently). */
function canonical(p) {
  const rest = [];
  let probe = path.resolve(p);
  while (!fs.existsSync(probe) && path.dirname(probe) !== probe) {
    rest.unshift(path.basename(probe));
    probe = path.dirname(probe);
  }
  return path.join(fs.realpathSync.native(probe), ...rest);
}

export function assertProjectRoot(dir, dataDir, backupDir = dataDir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('Enter the full folder path');
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('Folder does not exist');
  const real = canonical(dir);
  if (real === path.parse(real).root) throw new Error('A whole drive cannot be a project');
  if (isInside(real, canonical(os.homedir()))) throw new Error('Choose a project folder, not your home folder or its parent');
  for (const [folder, name] of [[dataDir, 'data'], [backupDir, 'backup']]) {
    const own = canonical(folder);
    if (isInside(real, own) || isInside(own, real)) throw new Error(`The project and the TaskFixer ${name} folder must not overlap`);
  }
  return real;
}
