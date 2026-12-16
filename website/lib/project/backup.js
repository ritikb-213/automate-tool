import { zipSync } from 'fflate';
import * as db from '../db.js';
import { isSecretPath } from './protected.js';
import { ensureWritable, fileExists, getFile, loadFolder, readText, removeFile, writeFile } from './fs.js';
import { planChanges, syntaxError } from './edits.js';

const MAX_BACKUP_BYTES = 500 * 1024 * 1024;

async function sha256(blob) {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const textHash = (text) => sha256(new Blob([text]));

/** Copies every project file into browser storage and reads each one back to verify it. Throws on any problem. */
export async function createBackup(project, label, onProgress = () => {}) {
  const fresh = await loadFolder(project.handle);
  if (fresh.truncated) throw new Error('This folder has too many files to back up safely. Choose a smaller folder.');
  const paths = [...fresh.files.keys()].filter((p) => !isSecretPath(p));
  const id = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const record = { id, project: project.name, label, createdAt: new Date().toISOString(), paths: [], bytes: 0, changes: [], verified: false };
  try {
    for (const [i, path] of paths.entries()) {
      const file = await getFile(fresh, path);
      record.bytes += file.size;
      if (record.bytes > MAX_BACKUP_BYTES) throw new Error('The project is over 500 MB, too large to back up in the browser.');
      const copy = new Blob([await file.arrayBuffer()]);
      await db.put('backupFiles', `${id}/${path}`, copy);
      if ((await sha256(await db.get('backupFiles', `${id}/${path}`))) !== (await sha256(file))) throw new Error(`Backup check failed for ${path}`);
      record.paths.push(path);
      if (i % 25 === 0) onProgress(`Backing up ${i + 1} of ${paths.length} files`);
    }
    record.verified = true;
    await db.put('backups', id, record);
    return record;
  } catch (err) {
    await deleteBackup({ ...record, paths: record.paths }).catch(() => {});
    throw new Error(`Backup failed, so nothing was changed. ${err.message}`);
  }
}

export const listBackups = async (projectName) =>
  (await db.all('backups')).filter((b) => b.project === projectName).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

export async function deleteBackup(record) {
  for (const path of record.paths) await db.remove('backupFiles', `${record.id}/${path}`);
  await db.remove('backups', record.id);
}

export async function backupZip(record) {
  const entries = {};
  for (const path of record.paths) entries[path] = new Uint8Array(await (await db.get('backupFiles', `${record.id}/${path}`)).arrayBuffer());
  return new Blob([zipSync(entries, { level: 6 })], { type: 'application/zip' });
}

/** Permission, full backup, re-check against the files as they are now, then write. Rolls back on failure. */
export async function applyProposal(project, proposal, onProgress = () => {}) {
  await ensureWritable(project); // first, while the click still counts as permission to ask
  const record = await createBackup(project, proposal.summary, onProgress);
  const plan = await planChanges(project, proposal.changes);
  for (const [i, item] of plan.entries()) {
    if (item.before !== proposal.plan[i].before) throw new Error(`${item.path} changed since Claude read it. Ask Claude to look again.`);
  }
  const missing = plan.find((p) => p.action === 'modify' && !record.paths.includes(p.path));
  if (missing) throw new Error(`${missing.path} is not in the backup, so nothing was changed. Ask Claude to use the exact file path.`);
  onProgress('Applying changes');
  const written = [];
  try {
    for (const item of plan) {
      await writeFile(project, item.path, item.after);
      written.push(item);
    }
  } catch (err) {
    for (const item of written) {
      if (item.action === 'create') await removeFile(project, item.path);
      else await writeFile(project, item.path, item.before);
    }
    throw new Error(`Writing failed and was undone: ${err.message}`);
  }
  record.changes = await Promise.all(plan.map(async (p) => ({ path: p.path, action: p.action, afterHash: await textHash(p.after) })));
  await db.put('backups', record.id, record);
  const checks = plan.map((p) => ({ path: p.path, error: syntaxError(p.path, p.after) }));
  return { backupId: record.id, checks };
}

/** Restores only what that approval changed. Files you edited afterwards are left alone and reported. */
export async function undoChanges(project, backupId) {
  const record = await db.get('backups', backupId);
  if (!record) throw new Error('The backup for this change is no longer in this browser');
  await ensureWritable(project);
  const result = { restored: [], conflicts: [] };
  for (const change of record.changes) {
    const exists = await fileExists(project, change.path);
    if (change.action === 'create' && !exists) continue;
    if (exists) {
      if ((await textHash(await readText(project, change.path))) !== change.afterHash) {
        result.conflicts.push(change.path);
        continue;
      }
    }
    if (change.action === 'create') await removeFile(project, change.path);
    else await writeFile(project, change.path, await db.get('backupFiles', `${backupId}/${change.path}`));
    result.restored.push(change.path);
  }
  return result;
}
