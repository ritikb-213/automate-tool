// Changing the folder on the computer saves the ticket's files into the new one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { holdsAny, saveFiles } from '../web/src/saveToFolder.js';

const missing = () => Object.assign(new Error('missing'), { name: 'NotFoundError' });
/** A stand-in for the browser's folder handle, holding files by path. */
function folder(files = {}, prefix = '') {
  return {
    files,
    async getDirectoryHandle(name) { return folder(files, `${prefix}${name}/`); },
    async getFileHandle(name, { create }) {
      const key = `${prefix}${name}`;
      if (!(key in files) && !create) throw missing();
      return {
        getFile: async () => ({ arrayBuffer: async () => Buffer.from(files[key] || '') }),
        createWritable: async () => ({ write: async (b) => { files[key] = Buffer.from(b).toString(); }, close: async () => {} }),
      };
    },
  };
}
const b64 = (s) => Buffer.from(s).toString('base64');
const changed = [{ path: 'css/a.css', original: b64('old'), current: b64('new') }, { path: 'js/b.js', original: null, current: b64('added') }];

test('a new folder receives every changed file', async () => {
  const empty = folder();
  assert.equal(await holdsAny(empty, changed), false);
  await assert.rejects(saveFiles(empty, changed), /not the project folder/);
  const result = await saveFiles(empty, changed, {}, { createMissing: true });
  assert.deepEqual(empty.files, { 'css/a.css': 'new', 'js/b.js': 'added' });
  assert.equal(result.written.length, 2);
});

test('a file the person edited in the new folder is not overwritten', async () => {
  const edited = folder({ 'css/a.css': 'mine' });
  const result = await saveFiles(edited, changed, {}, { createMissing: true });
  assert.equal(edited.files['css/a.css'], 'mine');
  assert.deepEqual(result.skipped, ['css/a.css (changed on your computer)']);
});
