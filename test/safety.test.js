import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveInside, assertProjectRoot } from '../server/safety/pathGuard.js';
import { writeBlockReason, redact } from '../server/safety/protected.js';
import { saveOriginals, verifyBackup, restoreTaskChanges } from '../server/safety/backup.js';
import { planChanges, applyPlan } from '../server/safety/editor.js';
import { listScripts } from '../server/safety/commands.js';

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-'));
  const root = path.join(base, 'project');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.writeFileSync(path.join(root, '.git/HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(root, '.env'), 'API_KEY=abc\n');
  fs.writeFileSync(path.join(root, 'src/card.scss'), '.card {\r\n  padding: 8px;\r\n}\r\n');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { build: 'vite build', test: 'vitest && git push', lint: 'eslint . --fix' } }));
  return { base, root, backups: path.join(base, 'backups') };
}
const modify = (find, replace, p = 'src/card.scss') => [{ path: p, action: 'modify', edits: [{ find, replace }] }];

test('paths cannot leave the project', () => {
  const { base, root } = fixture();
  for (const bad of ['../x', 'src/../../x', '/etc/passwd', 'C:\\Windows\\x', 'a:stream', '.env.', 'ENV~1', 'src\\..\\..\\x']) {
    assert.throws(() => resolveInside(root, bad), undefined, bad);
  }
  fs.mkdirSync(path.join(base, 'outside'));
  fs.symlinkSync(path.join(base, 'outside'), path.join(root, 'link'), 'junction');
  assert.throws(() => resolveInside(root, 'link/file.js'), /leaves the project/);
  assert.throws(() => assertProjectRoot(os.homedir(), path.join(base, 'data')));
  assert.throws(() => assertProjectRoot(base, path.join(base, 'data')), /overlap/);
});

test('protected files are blocked and secrets redacted', () => {
  for (const p of ['.env', '.ENV.local', 'package.json', 'yarn.lock', '.git/config', 'wp-config.php', 'x/node_modules/a.js', 'dist/app.js']) {
    assert.ok(writeBlockReason(p), p);
  }
  assert.equal(writeBlockReason('src/components/Card.jsx'), null);
  const { root } = fixture();
  assert.throws(() => planChanges(root, modify('abc', 'def', '.env')), /cannot be modified/);
  const out = redact("const apiKey = 'supersecretvalue'; define('DB_PASSWORD', 'hunter22222');");
  assert.ok(!out.includes('supersecret') && !out.includes('hunter2'), out);
});

test('edits are targeted, keep CRLF, and refuse ambiguity or deletion', () => {
  const { root } = fixture();
  const plan = planChanges(root, modify('  padding: 8px;\n}', '  padding: 16px;\n}'));
  applyPlan(root, plan);
  assert.equal(fs.readFileSync(path.join(root, 'src/card.scss'), 'utf8'), '.card {\r\n  padding: 16px;\r\n}\r\n');
  assert.throws(() => planChanges(root, modify('nothing here', 'x')), /not found/);
  assert.throws(() => planChanges(root, modify('16px', '[REDACTED]')), /placeholder/);
  fs.writeFileSync(path.join(root, 'src/key.js'), "const apiKey = 'abcdef123456';\nconst a = 1;\n");
  assert.ok(!planChanges(root, modify('a = 1', 'a = 2', 'src/key.js'))[0].diff.includes('abcdef123456'));
  assert.throws(() => planChanges(root, modify('d', 'x')), /more than once/);
  assert.throws(() => planChanges(root, [{ path: 'src/card.scss', action: 'delete' }]), /never deleted/);
  assert.throws(() => planChanges(root, [{ path: 'src/card.scss', action: 'create', content: 'x' }]), /overwrite/);
});

test('a file changed after planning stops the whole apply', () => {
  const { root } = fixture();
  const plan = planChanges(root, [...modify('8px', '9px'), { path: 'src/new.scss', action: 'create', content: '.a {}\n' }]);
  fs.appendFileSync(path.join(root, 'src/card.scss'), '/* mine */');
  assert.throws(() => applyPlan(root, plan), /changed since/);
  assert.ok(!fs.existsSync(path.join(root, 'src/new.scss')));
});

test('only the files being changed are kept, verified and restored', () => {
  const { root, backups } = fixture();
  const plan = planChanges(root, [...modify('8px', '9px'), { path: 'src/new.scss', action: 'create', content: '.a {}\n' }]);
  const saved = saveOriginals(root, path.join(backups, 't1'), plan);
  assert.deepEqual(fs.readdirSync(path.join(saved.dir, 'files'), { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).sort(), ['src', 'src/card.scss'], 'nothing else is copied');
  applyPlan(root, plan);
  fs.writeFileSync(path.join(root, 'src/mine.txt'), 'my own file');
  const result = restoreTaskChanges(saved.dir, root, plan);
  assert.deepEqual([result.restored, result.removed, result.conflicts], [['src/card.scss'], ['src/new.scss'], []]);
  assert.ok(fs.existsSync(path.join(root, 'src/mine.txt')));

  fs.writeFileSync(path.join(root, 'src/card.scss'), 'edited later');
  assert.deepEqual(restoreTaskChanges(saved.dir, root, plan).conflicts, ['src/card.scss']);
  fs.writeFileSync(path.join(saved.dir, 'files/src/card.scss'), 'corrupt');
  assert.throws(() => verifyBackup(saved.dir), /damaged/);
});

test('dangerous project scripts are refused', () => {
  const { root } = fixture();
  const byName = Object.fromEntries(listScripts(root).map((s) => [s.name, s.blocked]));
  assert.equal(byName.build, null);
  assert.ok(byName.test && byName.lint);
});
