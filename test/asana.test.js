import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAsanaApi, taskGid } from '../server/platforms/asanaApi.js';

const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => (status < 400 ? { data } : { errors: [{ message: 'nope' }] }), arrayBuffer: async () => Buffer.from('PNGDATA') });
function fakeAsana(calls = []) {
  return async (url, init = {}) => {
    calls.push({ url, auth: init.headers?.authorization });
    if (url.includes('S3-signed')) return json(null);
    if (init.headers?.authorization !== 'Bearer good-token-123456') return json(null, 401);
    if (url.includes('/users/me')) return json({ gid: '1', name: 'Ritik', email: 'r@example.com', workspaces: [{ gid: '9', name: 'Agency' }] });
    if (url.includes('/tasks?assignee=me')) return json([{ gid: '1200000000000555', name: 'Fix header', notes: 'Logo overlaps', created_at: '2026-12-01', completed: false, permalink_url: 'https://app.asana.com/0/1200000000000001/1200000000000555', due_on: '2026-12-30', projects: [{ name: 'Site' }] }, { gid: '556', name: 'Done thing', completed: true }]);
    if (url.includes('/tasks/1200000000000555/stories')) return json([{ type: 'comment', text: 'See https://example.com/page', created_at: 'x', created_by: { name: 'Dana' } }, { type: 'system', text: 'moved' }]);
    if (url.includes('/tasks/1200000000000555/attachments')) return json([{ name: 'shot.png', download_url: 'https://s3.example/S3-signed/a.png' }, { name: 'brief.pdf', download_url: 'https://s3.example/S3-signed/b.pdf' }]);
    if (url.includes('/tasks/1200000000000555')) return json({ gid: '1200000000000555', name: 'Fix header', notes: 'Logo overlaps', permalink_url: 'https://app.asana.com/0/1200000000000001/1200000000000555', completed: false, assignee: { name: 'Ritik' } });
    return json(null, 404);
  };
}

test('asana: task numbers are found in the usual address shapes', () => {
  assert.equal(taskGid('https://app.asana.com/0/1200000000000001/1200000000000555'), '1200000000000555');
  assert.equal(taskGid('https://app.asana.com/1/123456/project/222222/task/333333?focus=true'), '333333');
});

test('asana api: a bad token is refused and never saved; a good one is saved privately and lists and reads tasks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-asana-'));
  const calls = [];
  const api = createAsanaApi(dir, { fetchImpl: fakeAsana(calls) });
  await assert.rejects(api.connect('wrong-token-123456'), /did not accept/);
  assert.equal(api.hasToken(), false);
  assert.equal((await api.connect('good-token-123456')).name, 'Ritik');
  assert.equal(api.hasToken(), true);
  assert.equal(fs.statSync(path.join(dir, 'asana-token.json')).mode & 0o077, 0, 'only the owner can read the token file');
  assert.deepEqual((await api.check()).ok, true);
  const tasks = await api.listTasks();
  assert.equal(tasks.length, 1, 'completed tasks are skipped');
  assert.equal(tasks[0].taskUrl, 'https://app.asana.com/0/1200000000000001/1200000000000555');
  assert.ok(tasks[0].key);
  const out = path.join(dir, 'out');
  const page = await api.readTask('https://app.asana.com/0/1200000000000001/1200000000000555', out);
  assert.match(page.text, /Logo overlaps/);
  assert.match(page.text, /Dana.*See https:\/\/example.com\/page/);
  assert.doesNotMatch(page.text, /moved/);
  assert.equal(page.screenshots.length, 1);
  assert.equal(page.unread[0].reason, 'not a picture');
  assert.ok(fs.existsSync(page.screenshots[0].file));
  assert.ok(calls.filter((c) => c.url.includes('S3-signed')).every((c) => !c.auth), 'the token is not sent to the file host');
  api.remove();
  assert.equal(api.hasToken(), false);
  assert.equal((await api.check()).ok, false);
});

// ---- through the app (hosted): token connect, state, list, and that the token is never sent back ----
import { createApp } from '../server/app.js';
async function hosted(asanaFetch) {
  const prev = process.env.HOST;
  process.env.HOST = '0.0.0.0';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-asana-app-'));
  const mails = [];
  const config = { dataDir: path.join(dir, 's'), projectsDir: path.join(dir, 'p'), backupDir: path.join(dir, 'b'), port: 0, aiModel: 'x', vscodePath: '', publicUrl: 'https://tf.example.com', allowedOrigins: [], trustProxyHops: 1 };
  const { app, close } = createApp(config, { provider: { name: 't', status: async () => ({ installed: true, signedIn: false }) }, gemini: { name: 'G', configured: () => true, models: ['m'], complete: async () => '{"tasks":[]}' }, signInBrowser: async () => {}, mailer: { enabled: true, send: async (m) => { mails.push(m); } }, asanaFetch });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, mails, dir, stop: async () => { server.close(); await close(); process.env.HOST = prev; if (prev === undefined) delete process.env.HOST; } };
}
const call = async (base, method, url, body, cookie) => {
  const res = await fetch(`${base}${url}`, { method, headers: { 'content-type': 'application/json', 'x-taskfixer': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sess = (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('tf_session=') && c !== 'tf_session=');
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: sess || '' };
};

test('app: an Asana access token connects Asana without a browser sign-in and lists tasks', async () => {
  const t = await hosted(fakeAsana());
  try {
    await call(t.base, 'POST', '/api/auth/register', { email: 'lee@example.com', password: 'Str0ng-pass!', name: 'Lee' });
    const token = decodeURIComponent(t.mails[0].text.match(/token=([^\s&]+)/)[1]);
    const { cookie } = await call(t.base, 'POST', '/api/auth/verify', { token });
    const bad = await call(t.base, 'POST', '/api/platforms/asana/token', { token: 'wrong-token-123456' }, cookie);
    assert.equal(bad.status, 400);
    assert.match(bad.json.error, /did not accept/);
    const ok = await call(t.base, 'POST', '/api/platforms/asana/token', { token: 'good-token-123456' }, cookie);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.name, 'Ritik');
    const state = await call(t.base, 'GET', '/api/state', null, cookie);
    const asana = state.json.platforms.find((p) => p.key === 'asana');
    assert.equal(asana.connected, true);
    assert.equal(asana.viaToken, true);
    assert.ok(!JSON.stringify(state.json).includes('good-token-123456'), 'the token never leaves the server');
    const list = await call(t.base, 'POST', '/api/platforms/asana/read', {}, cookie);
    assert.equal(list.status, 200, JSON.stringify(list.json));
    assert.equal(list.json.length ?? list.json.tasks?.length, 1);
    const removed = await call(t.base, 'POST', '/api/platforms/asana/token/remove', { approved: true }, cookie);
    assert.equal(removed.status, 200);
    const after = await call(t.base, 'GET', '/api/state', null, cookie);
    assert.equal(after.json.platforms.find((p) => p.key === 'asana').connected, false);
  } finally { await t.stop(); }
});

test('Connect Asana: code is exchanged, the short token is renewed, and only refresh data is kept on this side', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-oauth-'));
  const sent = [];
  const fetchImpl = async (url, options = {}) => {
    if (String(url).endsWith('/-/oauth_token')) {
      const body = Object.fromEntries(options.body);
      sent.push(body.grant_type);
      return new Response(JSON.stringify({ access_token: `a${sent.length}`, refresh_token: 'r1', expires_in: body.grant_type === 'authorization_code' ? 1 : 3600, data: { name: 'Kim' } }));
    }
    sent.push(options.headers.authorization);
    return new Response(JSON.stringify({ data: { name: 'Kim', email: 'k@x.com', workspaces: [] } }));
  };
  const api = createAsanaApi(dir, { fetchImpl, clientId: 'id', clientSecret: 'sec' });
  assert.ok(api.oauthReady && !api.hasToken());
  const link = new URL(api.authorizeUrl({ redirectUri: 'https://t.example/cb', state: 's', challenge: 'c' }));
  assert.equal(link.origin, 'https://app.asana.com');
  assert.ok(!link.search.includes('sec'));
  await api.finishOAuth({ code: 'code', redirectUri: 'https://t.example/cb', verifier: 'v' });
  assert.equal((await api.check()).ok, true);
  assert.equal((await api.check()).ok, true);
  assert.deepEqual(sent, ['authorization_code', 'refresh_token', 'Bearer a2', 'Bearer a2']);
  api.remove();
  assert.equal(api.hasToken(), false);
});
