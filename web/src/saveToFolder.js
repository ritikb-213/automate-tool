// Writes the files a task changed back into the project folder on this computer, using the browser's own folder
// permission (Chrome and Edge). A file that was edited on the computer since is never overwritten.
const DB = 'taskfixer-folders';

const db = () => new Promise((resolve, reject) => {
  const open = indexedDB.open(DB, 1);
  open.onupgradeneeded = () => open.result.createObjectStore('folders');
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});
const run = async (mode, work) => {
  const base = await db();
  return new Promise((resolve, reject) => {
    const request = work(base.transaction('folders', mode).objectStore('folders'));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};
export const remembered = (projectId) => run('readonly', (s) => s.get(projectId)).catch(() => undefined);
export const remember = (projectId, value) => run('readwrite', (s) => s.put(value, projectId)).catch(() => {});

async function fileAt(folder, rel, create) {
  const parts = rel.split('/');
  const name = parts.pop();
  if ([...parts, name].some((p) => !p || p === '.' || p === '..')) throw new Error(`Unsafe file path: ${rel}`);
  let dir = folder;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
  return dir.getFileHandle(name, { create });
}

const base64 = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

async function read(folder, rel) {
  try {
    const file = await (await fileAt(folder, rel, false)).getFile();
    return base64(new Uint8Array(await file.arrayBuffer()));
  } catch (err) {
    if (err.name === 'NotFoundError') return null;
    throw err;
  }
}

/** `files`: [{ path, original, current }] as base64 or null. `saved`: what was last written, by path. */
export async function saveFiles(folder, files, saved = {}, { createMissing = false } = {}) {
  const local = await Promise.all(files.map((f) => read(folder, f.path)));
  const edited = files.filter((f) => f.original !== null);
  if (!createMissing && edited.length && edited.every((f) => local[files.indexOf(f)] === null)) throw new Error('This is not the project folder: none of the changed files are in it.');
  const result = { written: [], same: [], skipped: [], saved: { ...saved } };
  for (const [i, file] of files.entries()) {
    const now = local[i];
    if (file.current === null) { if (now !== null) result.skipped.push(`${file.path} (delete it yourself)`); continue; }
    if (now === file.current) { result.same.push(file.path); result.saved[file.path] = file.current; continue; }
    // In a newly chosen folder a file that is not there yet is simply added.
    if (now !== file.original && now !== saved[file.path] && !(createMissing && now === null)) { result.skipped.push(`${file.path} (changed on your computer)`); continue; }
    const out = await (await fileAt(folder, file.path, true)).createWritable();
    await out.write(Uint8Array.from(atob(file.current), (c) => c.charCodeAt(0)));
    await out.close();
    result.written.push(file.path);
    result.saved[file.path] = file.current;
  }
  return result;
}

/** Every file in a chosen folder, leaving out the folders that are never copied. */
export async function filesIn(folder, skip, base = '', found = []) {
  for await (const [name, handle] of folder.entries()) {
    const rel = base + name;
    if (skip.test(rel)) continue;
    if (handle.kind === 'directory') await filesIn(handle, skip, `${rel}/`, found);
    else found.push({ f: await handle.getFile(), rel });
  }
  return found;
}

/** Asks again for a folder chosen earlier. Browsers only allow this straight after a click. */
export async function allow(projectId) {
  const kept = await remembered(projectId);
  if (kept && await kept.folder.queryPermission({ mode: 'readwrite' }) !== 'granted') await kept.folder.requestPermission({ mode: 'readwrite' }).catch(() => {});
}

/** Whether the folder already holds any of the files. */
export async function holdsAny(folder, files) {
  return (await Promise.all(files.map((f) => read(folder, f.path)))).some((v) => v !== null);
}
