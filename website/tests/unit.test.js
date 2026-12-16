import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEdits, planChanges, syntaxError } from '../lib/project/edits.js';
import { normalizeRel } from '../lib/project/paths.js';
import { redact, isSecretPath } from '../lib/project/protected.js';
import { fromFileList } from '../lib/project/fs.js';
import { runTool } from '../lib/chat/tools.js';
import { inspectProject } from '../lib/project/checks.js';

const file = (path, content) => Object.assign(new File([content], path.split('/').pop()), {});
function project(files) {
  return fromFileList(Object.entries(files).map(([path, content]) => {
    const f = file(path, content);
    Object.defineProperty(f, 'webkitRelativePath', { value: `demo/${path}` });
    return f;
  }));
}

test('paths that could leave the folder are refused', () => {
  for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'C:\\x', 'a/b.', 'GIT~1/config', 'con', 'a:stream']) {
    assert.throws(() => normalizeRel(bad), bad);
  }
  assert.equal(normalizeRel('.\\src\\a.js'), 'src/a.js');
});

test('edits keep CRLF and need exactly one match', () => {
  assert.equal(applyEdits('a.js', 'a\r\nb\r\n', [{ find: 'a\nb', replace: 'c\nd' }]), 'c\r\nd\r\n');
  assert.throws(() => applyEdits('a.js', 'x x', [{ find: 'x', replace: 'y' }]), /more than once/);
  assert.throws(() => applyEdits('a.js', 'x', [{ find: 'z', replace: 'y' }]), /not found/);
});

test('secrets are hidden from Claude and cannot be changed', async () => {
  const p = project({ '.env': 'KEY=abc', 'src/a.js': 'const apiKey = "sk-ant-abcdefghijklmnopqrstuvwxyz123456";\n' });
  assert.ok(isSecretPath('.env'));
  await assert.rejects(runTool(p, 'read_file', { path: '.env' }), /never shared/);
  assert.doesNotMatch((await runTool(p, 'list_files', {})).result, /\.env/);
  assert.doesNotMatch((await runTool(p, 'read_file', { path: 'src/a.js' })).result, /abcdefghij/);
  assert.doesNotMatch((await runTool(p, 'search_files', { query: 'apiKey' })).result, /abcdefghij/);
  assert.doesNotMatch(redact('password = "hunter2hunter2"'), /hunter2/);
  for (const path of ['.env', 'package.json', 'node_modules/x/i.js', 'dist/app.js', '.git/config']) {
    await assert.rejects(planChanges(p, [{ path, action: 'create', content: 'x', reason: '' }]), Error, path);
  }
});

test('a proposal is planned without writing, and one bad change rejects all', async () => {
  const p = project({ 'a.js': 'export const a = 1;\n' });
  const plan = await planChanges(p, [{ path: 'a.js', action: 'modify', reason: 'r', edits: [{ find: '= 1', replace: '= 2' }] }]);
  assert.equal(plan[0].after, 'export const a = 2;\n');
  assert.match(plan[0].diff, /\+export const a = 2;/);
  await assert.rejects(planChanges(p, [{ path: 'a.js', action: 'modify', edits: [{ find: '= 1', replace: '= 2' }] }, { path: 'nope.js', action: 'modify', edits: [] }]), /not found/);
  assert.match(syntaxError('a.js', 'const = ;'), /./);
});

test('quick checks find broken imports and missing packages', async () => {
  const info = await inspectProject(project({
    'package.json': '{"dependencies":{"react":"19"}}',
    'src/a.jsx': "import x from './gone';\nimport y from 'left-pad';\nimport React from 'react';\nexport default () => <b>{x}{y}</b>;\n",
  }));
  assert.deepEqual(info.issues.map((i) => i.type).sort(), ['Broken import', 'Missing package']);
});
