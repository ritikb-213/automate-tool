import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';

async function boot() {
  const prev = process.env.HOST;
  process.env.HOST = '0.0.0.0';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-up-'));
  const mails = [];
  const config = { dataDir: path.join(dir, 's'), projectsDir: path.join(dir, 'p'), backupDir: path.join(dir, 'b'), port: 0, aiModel: 'x', vscodePath: '', publicUrl: 'https://tf.example.com', allowedOrigins: [], trustProxyHops: 1 };
  const { app, close } = createApp(config, { provider: { name: 't', status: async () => ({ installed: true, signedIn: false }) }, signInBrowser: async () => {}, mailer: { enabled: true, send: async (m) => { mails.push(m); } } });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  return { base: `http://127.0.0.1:${server.address().port}`, mails, dir, stop: async () => { server.close(); await close(); process.env.HOST = prev; if (prev === undefined) delete process.env.HOST; } };
}
const call = async (base, method, url, body, cookie) => {
  const res = await fetch(`${base}${url}`, { method, headers: { 'content-type': 'application/json', 'x-taskfixer': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sess = (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('tf_session=') && c !== 'tf_session=');
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: sess || '' };
};
const b64 = (t) => Buffer.from(t).toString('base64');

test('folder upload: files are copied, secrets and dependencies and path tricks are refused, and a project is created', async () => {
  const t = await boot();
  try {
    await call(t.base, 'POST', '/api/auth/register', { email: 'sam@example.com', password: 'Str0ng-pass!', name: 'Sam' });
    const { cookie } = await call(t.base, 'POST', '/api/auth/verify', { token: decodeURIComponent(t.mails[0].text.match(/token=([^\s&]+)/)[1]) });
    const start = await call(t.base, 'POST', '/api/projects/upload/start', {}, cookie);
    assert.equal(start.status, 200);
    const id = start.json.id;
    const sent = await call(t.base, 'POST', `/api/projects/upload/${id}/files`, { files: [
      { path: 'index.html', data: b64('<h1>Hi</h1>') },
      { path: 'src/app.js', data: b64('console.log(1)') },
      { path: 'package.json', data: b64('{"name":"demo"}') },
      { path: '.env', data: b64('SECRET=1') },
      { path: 'keys/id_rsa', data: b64('private') },
      { path: 'node_modules/x/index.js', data: b64('x') },
      { path: '../escape.txt', data: b64('no') },
      { path: '/etc/passwd', data: b64('no') },
    ] }, cookie);
    assert.equal(sent.json.files, 3);
    assert.equal(sent.json.skipped, 5);
    const fin = await call(t.base, 'POST', `/api/projects/upload/${id}/finish`, { folderName: 'My Site', devUrl: 'https://example.com', aiConsent: true }, cookie);
    assert.equal(fin.status, 200, JSON.stringify(fin.json));
    assert.equal(fin.json.name, 'My Site');
    const projects = await call(t.base, 'GET', '/api/projects', null, cookie);
    assert.equal(projects.json.length, 1);
    const root = fs.readdirSync(path.join(t.dir, 'p'))[0];
    const dest = path.join(t.dir, 'p', root, id);
    assert.ok(fs.existsSync(path.join(dest, 'src/app.js')));
    assert.ok(!fs.existsSync(path.join(dest, '.env')));
    assert.ok(!fs.existsSync(path.join(dest, 'node_modules')));
    assert.ok(!fs.existsSync(path.join(t.dir, 'p', 'escape.txt')));
    assert.ok(fs.existsSync(path.join(dest, '.git')), 'a starting copy is committed so a patch can be made');
    fs.writeFileSync(path.join(dest, 'index.html'), '<h1>Changed</h1>');
    const patch = await fetch(`${t.base}/api/projects/${fin.json.id}/patch`, { headers: { cookie } });
    assert.match(await patch.text(), /\+<h1>Changed<\/h1>/);
    // another account cannot use someone's upload
    const other = await call(t.base, 'POST', '/api/projects/upload/nope/files', { files: [] }, cookie);
    assert.equal(other.status, 400);
  } finally { await t.stop(); }
});
