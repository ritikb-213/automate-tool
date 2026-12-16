// Opening the project in VS Code: several ways are tried, and a failure says what was tried.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openInVsCode, vsCodeCandidates } from '../server/editor.js';

test('VS Code is found in the usual Windows places, and your own path comes first', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)', VSCODE_PATH: 'D:\\tools\\Code.exe' };
  const list = vsCodeCandidates(env, 'win32');
  assert.equal(list[0].file, 'D:\\tools\\Code.exe');
  assert.equal(list[0].kind, 'exe');
  const files = list.map((c) => c.file.replace(/\\/g, '/'));
  assert.ok(files.some((f) => f.endsWith('AppData/Local/Programs/Microsoft VS Code/Code.exe')));
  assert.ok(files.some((f) => f.endsWith('Program Files (x86)/Microsoft VS Code/bin/code.cmd')));
  assert.ok(list.some((c) => c.kind === 'uri'), 'the vscode:// link is the last resort');
});

test('it moves on to the next way when one fails, and says what failed when all do', async () => {
  const node = process.execPath;
  const works = { kind: 'cli', file: node, label: 'a working command', args: () => ['-e', '0'] };
  // The first way is not installed; the second works.
  await openInVsCode('/tmp/project', { candidates: [{ kind: 'cli', file: '/nope/code', label: 'missing one' }, works] });
  await assert.rejects(
    openInVsCode('/tmp/my project', { candidates: [{ kind: 'cli', file: '/nope/code', label: 'missing one' }, { kind: 'cli', file: node, label: 'failing one', args: () => ['-e', 'process.exit(3)'] }] }),
    (err) => /Tried: missing one: not installed there; failing one: stopped with code 3/.test(err.message) && /VSCODE_PATH/.test(err.message) && /my project/.test(err.message),
  );
});
