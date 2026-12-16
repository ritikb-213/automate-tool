import { normalizeRel } from './paths.js';

export const SKIP_DIRS = new Set(['node_modules', '.git', '.next', '.cache', 'dist', 'build', 'out', 'coverage', 'vendor', '.vercel', '.svn']);
export const MAX_FILES = 6000;

export const canPickFolder = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

async function walk(dir, prefix, files) {
  for await (const [name, handle] of dir.entries()) {
    if (files.size >= MAX_FILES) return;
    const path = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === 'directory') {
      if (!SKIP_DIRS.has(name)) await walk(handle, path, files);
    } else if (!name.endsWith('.crswap')) files.set(path, { handle });
  }
}

/** Opens the system folder picker. Read access only; write access is asked when you approve a change. */
export async function pickFolder() {
  const handle = await window.showDirectoryPicker({ id: 'taskfixer-project', mode: 'read' });
  return loadFolder(handle);
}

export async function loadFolder(handle) {
  const files = new Map();
  await walk(handle, '', files);
  return { id: crypto.randomUUID(), name: handle.name, handle, files, writable: true, truncated: files.size >= MAX_FILES };
}

/** Fallback for browsers without the File System Access API: read-only copy of the chosen folder. */
export function fromFileList(list) {
  const files = new Map();
  let name = 'project';
  for (const file of list) {
    const parts = (file.webkitRelativePath || file.name).split('/');
    if (parts.length > 1) name = parts.shift();
    if (parts.slice(0, -1).some((p) => SKIP_DIRS.has(p)) || files.size >= MAX_FILES) continue;
    files.set(parts.join('/'), { file });
  }
  return { id: crypto.randomUUID(), name, handle: null, files, writable: false, truncated: files.size >= MAX_FILES };
}

export async function getFile(project, path) {
  const entry = project.files.get(path);
  if (entry) return entry.file || entry.handle.getFile();
  if (!project.handle) throw new Error(`File not found: ${path}`);
  const { dir, name } = await parentOf(project, path, false); // created since the folder was read
  return (await dir.getFileHandle(name)).getFile();
}

export async function readText(project, path, limit = 400_000) {
  const file = await getFile(project, path);
  if (file.size > limit) throw new Error(`${path} is too large to open (${Math.round(file.size / 1024)} KB)`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.includes(0)) throw new Error(`${path} is not a text file`);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`${path} is not a UTF-8 text file`);
  }
}

export async function ensureWritable(project) {
  const { handle } = project;
  if (!handle) throw new Error('This browser opened the folder read-only');
  if (!handle.queryPermission) return;
  if ((await handle.queryPermission({ mode: 'readwrite' })) === 'granted') return;
  if ((await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Permission to edit the folder was not given. Nothing was changed.');
}

async function parentOf(project, path, create) {
  const parts = normalizeRel(path).split('/');
  const name = parts.pop();
  let dir = project.handle;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
  return { dir, name };
}

export async function fileExists(project, path) {
  try {
    const { dir, name } = await parentOf(project, path, false);
    await dir.getFileHandle(name);
    return true;
  } catch (err) {
    if (err.name === 'NotFoundError') return false;
    throw err;
  }
}

/** The browser writes to a temporary file and swaps it in on close, so a file is never left half written. */
export async function writeFile(project, path, data) {
  const { dir, name } = await parentOf(project, path, true);
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
  project.files.set(path, { handle });
}

export async function removeFile(project, path) {
  const { dir, name } = await parentOf(project, path, false);
  await dir.removeEntry(name);
  project.files.delete(path);
}
