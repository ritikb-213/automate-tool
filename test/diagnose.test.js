// Finding the real cause of a failure, and fixing it the right way: install, or change code.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { diagnose } from '../server/diagnose/diagnose.js';
import { installPlan } from '../server/safety/install.js';

const VITE = `[plugin:vite:import-analysis] Failed to resolve import "react-slick" from "src/pages/Home.jsx". Does the file exist? E:/Redeign site/leena-ambwani/src/pages/Home.jsx:2:19 1 | import { useMemo } from "react"; 2 | import Slider from "react-slick"; 3 | import "slick-carousel/slick/slick.css";`;
const folder = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-diag-'));
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); }
  return dir;
};

test('the real cause is found for the screen in the bug report, and told apart from a code problem', () => {
  const listed = folder({ 'package.json': JSON.stringify({ dependencies: { 'react-slick': '^0.30.2', 'slick-carousel': '^1.8.1' } }) });
  const found = diagnose({ root: listed, texts: [VITE, VITE] });
  assert.deepEqual(found.map((f) => f.kind), ['package-not-installed'], 'one cause, however many times it was seen');
  assert.equal(found[0].package, 'react-slick');
  assert.equal(found[0].fix.type, 'install');
  assert.match(found[0].cause, /changing code cannot fix it/);

  // The package is not in package.json and this ticket's change added the import: the fix is in the code.
  const bare = folder({ 'package.json': JSON.stringify({ dependencies: { react: '1' } }) });
  const mine = diagnose({ root: bare, texts: [VITE], added: '+import Slider from "react-slick";' });
  assert.equal(mine[0].kind, 'package-added-by-change');
  assert.equal(mine[0].fix.type, 'code');
  assert.equal(mine[0].alt.type, 'install');
  // The ticket itself asks for the package: install it, never swap it for hand-made code.
  const asked = diagnose({ root: bare, texts: [VITE], added: '+import Slider from "react-slick";', ticket: 'Wrap the cards in a react-slick Slider with dots' });
  assert.equal(asked[0].kind, 'package-required');
  assert.equal(asked[0].fix.type, 'install');
  assert.equal(asked[0].alt, undefined);
  // Not ours and not listed: it is the project's own gap.
  assert.equal(diagnose({ root: bare, texts: [VITE] })[0].kind, 'package-missing');

  // The pre-push check's own wording (from a real report) gets the same treatment.
  const dep = diagnose({ root: bare, texts: ['"react-slick" is not in this project’s package.json, so the site will not build', '"slick-carousel" is not in this project’s package.json, so the site will not build'], added: '+import Slider from "react-slick";\n+import "slick-carousel/slick/slick.css";', ticket: 'Use react-slick with slick-carousel css' });
  assert.deepEqual(dep.map((f) => [f.package, f.kind, f.fix.type]), [['react-slick', 'package-required', 'install'], ['slick-carousel', 'package-required', 'install']]);
  // Other tools say the same thing in other words.
  assert.equal(diagnose({ root: listed, texts: ["Module not found: Error: Can't resolve 'slick-carousel/slick/slick.css' in '/p/src'"] })[0].package, 'slick-carousel');
  assert.equal(diagnose({ root: listed, texts: ["Error: Cannot find module '@scope/pkg/deep'"] })[0].package, '@scope/pkg');
  assert.equal(diagnose({ root: listed, texts: ['Failed to resolve import "./Card" from "src/pages/Home.jsx"'] })[0].kind, 'missing-file');
  assert.equal(diagnose({ root: listed, texts: ['net::ERR_CONNECTION_REFUSED at http://localhost:5173'] })[0].kind, 'site-not-running');
  assert.equal(diagnose({ root: listed, texts: ['[plugin:vite:react-babel] src/App.jsx: Unexpected token (12:4)  src/App.jsx:12:4'] })[0].kind, 'code-error');
  assert.deepEqual(diagnose({ root: listed, texts: ['Failed to load resource: 500'] }), []);
});

test('CSS and HTML mistakes are caught before the page is ever opened', async () => {
  const { validateFiles } = await import('../server/validation/validate.js');
  const checks = validateFiles('/tmp', [
    { path: 'a.html', action: 'create', before: '', after: '<div id="a"><p>hi</div><span id="a"></span>' },
    { path: 'a.scss', action: 'create', before: '', after: '.a{colour:red;width:600px;margin:1px;margin:2px}' },
  ]);
  const says = (re) => checks.some((c) => re.test(`${c.name} ${c.detail}`));
  assert.ok(says(/not closed before/));
  assert.ok(says(/id="a" is used 2 times/));
  assert.ok(says(/colour.*Did you mean “color”/));
  assert.ok(says(/fixed width of 600px/));
  assert.ok(says(/margin twice/));
});

test('an install is built only from a real package name', () => {
  const root = folder({ 'package.json': '{}' });
  assert.match(installPlan(root, 'react-slick', 'add').command, /^npm install --ignore-scripts --no-audit --no-fund react-slick$/);
  assert.ok(installPlan(root, 'react-slick', 'listed').args.includes('--no-save'));
  for (const bad of ['x; rm -rf /', '../evil', 'a b', 'https://x.test/p.tgz', '-g', 'x&&y', '']) assert.throws(() => installPlan(root, bad, 'add'), /valid package name/, bad);
  assert.match(installPlan(folder({ 'package.json': '{}', 'yarn.lock': '' }), 'x', 'add').manual, /^yarn add x$/);
});

test('install after approval, fix with code for the rest, never a futile retry', async (t) => {
  const project = folder({
    'package.json': JSON.stringify({ name: 'site', dependencies: { 'fake-slick': 'file:./vendor/fake-slick' } }, null, 2),
    'vendor/fake-slick/package.json': JSON.stringify({ name: 'fake-slick', version: '1.0.0' }),
    'src/Home.jsx': 'import Slider from "fake-slick";\nexport default () => Slider;\n',
  });
  const prompts = [];
  const provider = { name: 'test', status: async () => ({ installed: true, signedIn: true }), complete: async ({ prompt }) => { prompts.push(prompt); return JSON.stringify({ headline: 'none', changes: [] }); } };
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-diag-data-')), 'data') }), reloadDelayMs: 50 };
  const made = createApp(config, { provider, openEditor: async () => {} });
  made.settings.update({ claudeConnected: true });
  t.after(() => made.close());
  const server = await new Promise((r) => { const s = made.app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const call = async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) } : {})).json();
  const { id: projectId } = await call('/projects', { folder: project, name: 'Diag', aiConsent: true });
  const { id } = await call('/tasks', { projectId, description: 'Add a slider' });
  const failed = (extra = {}) => {
    const task = made.store.get('tasks', id);
    Object.assign(task, {
      status: 'verification_failed', pushedAt: new Date().toISOString(), restored: false,
      changes: [{ path: 'src/Home.jsx', action: 'modify', reason: 'slider', diff: '+import Slider from "fake-slick";' }],
      validation: [{ name: 'Page error', status: 'fail', file: 'desktop http://localhost:5173/', detail: VITE.replaceAll('react-slick', 'fake-slick') }], ...extra,
    });
    task.diagnosis = made.pipeline.diagnoseTask(task);
    made.store.save('tasks', task);
    return task;
  };

  const task = failed();
  assert.equal(task.diagnosis[0].kind, 'package-not-installed');
  assert.ok(!fs.existsSync(path.join(project, 'node_modules', 'fake-slick')));

  // "Fix these problems" does not send the AI after something code cannot fix.
  const refused = await call(`/tasks/${id}/fix`, { approved: true });
  assert.equal(prompts.length, 0);
  assert.match(refused.error, /not in the code, so changing code cannot fix them/);

  // Installing needs the button's approval, a real finding, and changes only node_modules.
  assert.match((await call(`/tasks/${id}/install`, { finding: task.diagnosis[0].id })).error, /needs your approval/);
  assert.match((await call(`/tasks/${id}/install`, { approved: true, finding: 'nope' })).error, /no install step/);
  const manifest = fs.readFileSync(path.join(project, 'package.json'), 'utf8');
  const done = await call(`/tasks/${id}/install`, { approved: true, finding: task.diagnosis[0].id });
  assert.equal(done.error, undefined, done.error);
  assert.ok(fs.existsSync(path.join(project, 'node_modules', 'fake-slick', 'package.json')));
  assert.equal(fs.readFileSync(path.join(project, 'package.json'), 'utf8'), manifest, 'package.json is untouched');
  const after = made.store.get('tasks', id);
  assert.ok(after.diagnosis[0].resolved);
  assert.match(after.diagnosis[0].resolvedNote, /Run verification again/);
  assert.equal(after.installs.length, 1);

  // A change that brought in a package the project lacks is fixed in code, told what not to do.
  const bare = failed({ diagnosis: undefined });
  bare.diagnosis = [{ ...bare.diagnosis[0], package: 'fake-slick', title: 'x', cause: 'y', kind: 'package-added-by-change', fix: { type: 'code', label: 'Fix with code' }, resolved: false, seen: 2, evidence: 'Failed to resolve import "fake-slick"' }];
  made.store.save('tasks', bare);
  await call(`/tasks/${id}/fix`, { approved: true });
  for (let n = 0; n < 50 && !prompts.length; n += 1) await new Promise((r) => setTimeout(r, 100));
  assert.match(prompts[0], /Never replace a requested library with hand-made code/);
  assert.match(prompts[0], /Only for “fake-slick”, which the ticket does not ask for/);
  assert.match(prompts[0], /Do not ask questions/);
  assert.match(prompts[0], /Raw evidence from the checks/);
  assert.match(prompts[0], /same problem came back[\s\S]*different approach/);

  // One-click repair: refuses before the first verification, and stops clearly when only you can fix it.
  assert.match((await call(`/tasks/${id}/autorepair`, {})).error, /needs your approval/);
  const down = failed({ validation: [{ name: 'Page error', status: 'fail', file: 'x', detail: 'net::ERR_CONNECTION_REFUSED at http://localhost:5173' }] });
  assert.equal(down.diagnosis[0].kind, 'site-not-running');
  await call(`/tasks/${id}/autorepair`, { approved: true });
  for (let n = 0; n < 50 && !/Automatic repair stopped/.test(made.store.get('tasks', id).log.map((l) => l.message).join('\n')); n += 1) await new Promise((r) => setTimeout(r, 100));
  assert.match(made.store.get('tasks', id).log.map((l) => l.message).join('\n'), /Automatic repair stopped\. The website could not be reached/);
});

test('a ticket that failed before the diagnosis existed is diagnosed when opened, and its chat knows the problem', async (t) => {
  const project = folder({ 'package.json': JSON.stringify({ name: 'site', dependencies: { react: '1' } }), 'src/Home.jsx': 'import Slider from "react-slick";\n' });
  const prompts = [];
  const provider = { name: 'test', status: async () => ({ installed: true, signedIn: true }), complete: async ({ prompt }) => { prompts.push(prompt); return JSON.stringify({ answer: 'Install it with the button.', change: '' }); } };
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-diag-data-')), 'data') }), reloadDelayMs: 50 };
  const made = createApp(config, { provider, openEditor: async () => {} });
  made.settings.update({ claudeConnected: true });
  const server = await new Promise((r) => { const s = made.app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(async () => { server.closeAllConnections(); server.close(); await made.close(); });
  const call = async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) } : {})).json();
  const { id: projectId } = await call('/projects', { folder: project, name: 'Old', aiConsent: true });
  const { id } = await call('/tasks', { projectId, description: 'Wrap the cards in a react-slick Slider' });
  const task = made.store.get('tasks', id);
  Object.assign(task, { status: 'verification_failed', pushedAt: new Date().toISOString(), restored: false, changes: [{ path: 'src/Home.jsx', action: 'modify', reason: 's', diff: '+import Slider from "react-slick";' }], validation: [{ name: 'Dependency', status: 'fail', file: 'src/pages/Home.jsx', detail: '"react-slick" is not in this project’s package.json, so the site will not build' }] });
  made.store.save('tasks', task);
  const opened = await call(`/tasks/${id}`);
  assert.equal(opened.diagnosis[0].package, 'react-slick');
  assert.equal(opened.diagnosis[0].fix.type, 'install');
  assert.equal(opened.problemLog.length, 1);
  await call(`/tasks/${id}/chat`, { text: 'Why is this failing?' });
  assert.match(prompts.at(-1), /Install react-slick/);
  assert.match(prompts.at(-1), /Never suggest removing a library/);
});

test('repair works before any verification: installs the missing package by itself, then stops at the push step', async (t) => {
  const project = folder({
    'package.json': JSON.stringify({ name: 'site', dependencies: { 'fake-slick': 'file:./vendor/fake-slick' } }, null, 2),
    'vendor/fake-slick/package.json': JSON.stringify({ name: 'fake-slick', version: '1.0.0' }),
    'src/Home.jsx': 'import Slider from "fake-slick";\nexport default () => Slider;\n',
  });
  const provider = { name: 'test', status: async () => ({ installed: true, signedIn: true }), complete: async () => JSON.stringify({ headline: 'x', changes: [] }) };
  const config = { ...loadConfig({ TASKFIXER_DATA_DIR: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-diag-data-')), 'data') }), reloadDelayMs: 50 };
  const made = createApp(config, { provider, openEditor: async () => {} });
  made.settings.update({ claudeConnected: true });
  const server = await new Promise((r) => { const s = made.app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(async () => { server.closeAllConnections(); server.close(); await made.close(); });
  const call = async (route, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) } : {})).json();
  const { id: projectId } = await call('/projects', { folder: project, name: 'Pre', aiConsent: true });
  const { id } = await call('/tasks', { projectId, description: 'Use fake-slick' });
  const task = made.store.get('tasks', id);
  Object.assign(task, { status: 'ready_for_push', pushedAt: null, restored: false, changes: [{ path: 'src/Home.jsx', action: 'modify', reason: 's', diff: '+import Slider from "fake-slick";' }], fileChecks: [{ name: 'Dependency', status: 'warn', file: 'src/Home.jsx', detail: '"fake-slick" is in package.json but is not installed on this computer. The site will show an error until it is installed.' }], validation: [] });
  made.store.save('tasks', task);
  const opened = await call(`/tasks/${id}`);
  assert.equal(opened.diagnosis[0].fix.type, 'install', 'a ready ticket is diagnosed before any verification');
  await call(`/tasks/${id}/autorepair`, { approved: true });
  for (let n = 0; n < 100 && !/Automatic repair finished/.test(made.store.get('tasks', id).log.map((l) => l.message).join('\n')); n += 1) await new Promise((r) => setTimeout(r, 100));
  assert.ok(fs.existsSync(path.join(project, 'node_modules', 'fake-slick', 'package.json')), 'installed by the tool, not by the person');
  const done = made.store.get('tasks', id);
  assert.equal(done.status, 'ready_for_push', 'still waits for your push confirmation');
  assert.match(done.log.map((l) => l.message).join('\n'), /Push the changes, then press the verification button/);
  assert.equal(done.repairStop, null);
});

test('a package installed after the project was added is no longer reported as missing from package.json', async () => {
  const { liveDependencies } = await import('../server/safety/install.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-live-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { react: '^19.0.0' } }));
  const saved = ['react'];
  assert.equal(liveDependencies(dir, saved).includes('react-slick'), false);
  // The tool (or you) installs it: package.json now lists it, the saved list is unchanged.
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { react: '^19.0.0', 'react-slick': '^0.31.0' }, devDependencies: { 'slick-carousel': '^1.8.1' } }));
  assert.deepEqual(liveDependencies(dir, saved).sort(), ['react', 'react-slick', 'slick-carousel']);
  assert.deepEqual(liveDependencies(path.join(dir, 'missing'), saved), ['react'], 'no package.json: fall back to the saved list');
});

test('text that already overlapped in the original design is not "fixed" again, but a new overlap still fails', async () => {
  const { validateScreens } = await import('../server/validation/validate.js');
  const shot = (overlaps) => ({ url: 'u', viewport: 'desktop', file: 'f.png', consoleErrors: [], overflow: false, culprits: [], clipped: [], overlaps });
  const before = [shot(['span.ribbon__word over span.ribbon__item'])];
  // The ribbon is animated, so a different pair is caught this time: same component, so it is the design, not a new bug.
  const same = validateScreens(before, [shot(['span.ribbon__word.is-outline over i'])]);
  assert.equal(same.some((c) => c.name === 'Layout' && c.status === 'fail'), false);
  // A different component now overlaps: that is a real new problem.
  const added = validateScreens(before, [shot(['h2.voice__title over p.voice__sub'])]);
  assert.equal(added.some((c) => c.name === 'Layout' && c.status === 'fail'), true);
  // Nothing to compare with (no Before data): only a warning, never a repair loop.
  const unknown = validateScreens([{ url: 'u', viewport: 'desktop', file: 'f.png', consoleErrors: [] }], [shot(['h2.a over p.b'])]);
  assert.equal(unknown.some((c) => c.name === 'Layout' && c.status === 'fail'), false);
});
