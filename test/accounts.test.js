import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server/app.js';

const CLIENT = 'cid-123.apps.googleusercontent.com';

async function boot(extra = {}, over = {}) {
  const prev = process.env.HOST;
  process.env.HOST = '0.0.0.0';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-acc-'));
  const mails = [];
  const mailer = { enabled: true, send: async (m) => { mails.push(m); } };
  const config = {
    dataDir: path.join(dir, 'state'), projectsDir: path.join(dir, 'projects'), backupDir: path.join(dir, 'backups'), port: 0, aiModel: 'x', vscodePath: '',
    publicUrl: 'https://tf.example.com', allowedOrigins: [], trustProxyHops: 1, googleClientId: CLIENT, googleClientSecret: 'secret', ...extra,
  };
  const { app, close } = createApp(config, { provider: { name: 'test', status: async () => ({ installed: true, signedIn: true }) }, signInBrowser: async () => {}, mailer, ...over });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const stop = async () => { server.close(); await close(); process.env.HOST = prev; if (prev === undefined) delete process.env.HOST; };
  return { base, mails, stop, dir };
}
const call = async (base, method, url, body, cookie) => {
  const res = await fetch(`${base}${url}`, { method, redirect: 'manual', headers: { 'content-type': 'application/json', 'x-taskfixer': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const setCookie = res.headers.getSetCookie?.() || [];
  const sess = setCookie.map((c) => c.split(';')[0]).find((c) => c.startsWith('tf_session='));
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: sess && sess !== 'tf_session=' ? sess : '', setCookie, headers: res.headers };
};
const tokenFrom = (mail) => decodeURIComponent(mail.text.match(/token=([^\s&]+)/)[1]);

test('email signup needs verification, then login works; wrong passwords are refused', async () => {
  const t = await boot();
  try {
    const weak = await call(t.base, 'POST', '/api/auth/register', { email: 'ann@example.com', password: 'short' });
    assert.equal(weak.status, 400);
    const reg = await call(t.base, 'POST', '/api/auth/register', { email: 'Ann@Example.com', password: 'Str0ng-pass!', name: 'Ann' });
    assert.equal(reg.status, 200);
    assert.equal(reg.json.needsVerification, true);
    assert.equal(reg.cookie, '', 'no session before the email is confirmed');
    assert.equal(t.mails.length, 1);
    const early = await call(t.base, 'POST', '/api/auth/login', { identifier: 'ann@example.com', password: 'Str0ng-pass!' });
    assert.equal(early.status, 403);
    assert.equal(early.json.code, 'unverified');
    const ver = await call(t.base, 'POST', '/api/auth/verify', { token: tokenFrom(t.mails[0]) });
    assert.equal(ver.status, 200);
    assert.ok(ver.cookie);
    const again = await call(t.base, 'POST', '/api/auth/verify', { token: tokenFrom(t.mails[0]) });
    assert.equal(again.status, 400, 'a link works once');
    const bad = await call(t.base, 'POST', '/api/auth/login', { identifier: 'ann@example.com', password: 'wrong-pass1' });
    assert.equal(bad.status, 401);
    assert.match(bad.json.error, /not correct|No account/);
    const none = await call(t.base, 'POST', '/api/auth/login', { identifier: 'nobody@example.com', password: 'wrong-pass1' });
    assert.equal(none.json.code, 'no_account', 'an unknown email is named as such');
    assert.equal(bad.json.code, 'bad_password');
    const ok = await call(t.base, 'POST', '/api/auth/login', { identifier: 'ann@example.com', password: 'Str0ng-pass!' });
    assert.equal(ok.status, 200);
    const me = await call(t.base, 'GET', '/api/auth/me', null, ok.cookie);
    assert.equal(me.json.user.email, 'ann@example.com');
    assert.ok(ok.setCookie.some((c) => /HttpOnly/i.test(c) && /SameSite=Lax/i.test(c)));
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.match(ok.headers.get('strict-transport-security') || '', /max-age/);
  } finally { await t.stop(); }
});

test('logout ends the session on the server, and password reset ends all sessions', async () => {
  const t = await boot();
  try {
    await call(t.base, 'POST', '/api/auth/register', { email: 'bo@example.com', password: 'Str0ng-pass!' });
    await call(t.base, 'POST', '/api/auth/verify', { token: tokenFrom(t.mails[0]) });
    const s1 = await call(t.base, 'POST', '/api/auth/login', { identifier: 'bo@example.com', password: 'Str0ng-pass!' });
    const s2 = await call(t.base, 'POST', '/api/auth/login', { identifier: 'bo@example.com', password: 'Str0ng-pass!' });
    await call(t.base, 'POST', '/api/auth/logout', {}, s1.cookie);
    assert.equal((await call(t.base, 'GET', '/api/state', null, s1.cookie)).status, 401, 'a copied cookie is dead after logout');
    assert.equal((await call(t.base, 'GET', '/api/state', null, s2.cookie)).status, 200);

    const f = await call(t.base, 'POST', '/api/auth/forgot', { email: 'bo@example.com' });
    assert.equal(f.status, 200);
    const unknown = await call(t.base, 'POST', '/api/auth/forgot', { email: 'ghost@example.com' });
    assert.equal(unknown.status, 200, 'same answer for unknown addresses');
    const resetMail = t.mails.at(-1);
    assert.match(resetMail.to, /bo@example.com/);
    assert.equal((await call(t.base, 'POST', '/api/auth/reset', { token: tokenFrom(resetMail), password: 'password' })).status, 400);
    assert.equal((await call(t.base, 'POST', '/api/auth/reset', { token: tokenFrom(resetMail), password: 'N3w-better-pass' })).status, 200);
    assert.equal((await call(t.base, 'POST', '/api/auth/reset', { token: tokenFrom(resetMail), password: 'N3w-better-pass2' })).status, 400, 'reset link is single use');
    assert.equal((await call(t.base, 'GET', '/api/state', null, s2.cookie)).status, 401, 'old sessions ended');
    assert.equal((await call(t.base, 'POST', '/api/auth/login', { identifier: 'bo@example.com', password: 'Str0ng-pass!' })).status, 401);
    assert.equal((await call(t.base, 'POST', '/api/auth/login', { identifier: 'bo@example.com', password: 'N3w-better-pass' })).status, 200);
  } finally { await t.stop(); }
});

test('repeated wrong logins are rate limited', async () => {
  const t = await boot();
  try {
    let last;
    for (let i = 0; i < 10; i += 1) last = await call(t.base, 'POST', '/api/auth/login', { identifier: 'x@example.com', password: `wrong-pass${i}` });
    assert.equal(last.status, 429);
    assert.ok(last.headers.get('retry-after'));
  } finally { await t.stop(); }
});

test('accounts are private: data, files and settings never cross between people', async () => {
  const t = await boot({}, {});
  try {
    const make = async (email) => {
      await call(t.base, 'POST', '/api/auth/register', { email, password: 'Str0ng-pass!' });
      const tok = tokenFrom(t.mails.at(-1));
      return (await call(t.base, 'POST', '/api/auth/verify', { token: tok })).cookie;
    };
    const a = await make('a@example.com');
    const b = await make('b@example.com');
    const pa = await call(t.base, 'POST', '/api/projects/git', { url: 'https://example.com/x/y', aiConsent: true }, a);
    assert.equal(pa.status, 400, 'only repository hosts are accepted');
    const arbitrary = await call(t.base, 'POST', '/api/projects', { folder: '/etc', aiConsent: true }, a);
    assert.equal(arbitrary.status, 400);
    assert.deepEqual((await call(t.base, 'GET', '/api/projects', null, b)).json, []);
    for (const url of ['/api/state', '/api/projects', '/api/tasks', '/api/account', '/files/aaaaaaaaaaaaaaaa/x.png', '/reads/aaaaaaaaaaaaaaaa/x.png']) {
      assert.equal((await call(t.base, 'GET', url)).status, 401, `${url} needs a sign-in`);
    }
    assert.equal((await call(t.base, 'GET', '/api/tasks/ffffffffffffffff', null, b)).status, 400);
    const noHeader = await fetch(`${t.base}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: b }, body: '{}' });
    assert.equal(noHeader.status, 403, 'state-changing calls need the app header');
    const evil = await fetch(`${t.base}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1', origin: 'https://evil.example', cookie: b }, body: '{}' });
    assert.equal(evil.status, 403, 'other websites are refused');
    const broken = await fetch(`${t.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: '{not json' });
    assert.equal(broken.status, 400);
    assert.doesNotMatch(await broken.text(), /SyntaxError|node_modules|\.js/);
    const dataFiles = ['users.json', 'sessions.json'].map((f) => fs.readFileSync(path.join(t.dir, 'state', f), 'utf8')).join('\n');
    assert.doesNotMatch(dataFiles, /Str0ng-pass/, 'no plain passwords on disk');
    assert.doesNotMatch(dataFiles, new RegExp(a.split('=')[1]), 'no raw session tokens on disk');
  } finally { await t.stop(); }
});

test('account settings: profile, password change, other sessions, delete', async () => {
  const t = await boot({}, {});
  try {
    await call(t.base, 'POST', '/api/auth/register', { email: 'cy@example.com', password: 'Str0ng-pass!' });
    const first = (await call(t.base, 'POST', '/api/auth/verify', { token: tokenFrom(t.mails.at(-1)) })).cookie;
    const second = (await call(t.base, 'POST', '/api/auth/login', { identifier: 'cy@example.com', password: 'Str0ng-pass!' })).cookie;
    assert.equal((await call(t.base, 'POST', '/api/account/profile', { name: 'Cy Q' }, first)).status, 200);
    const prof = (await call(t.base, 'GET', '/api/account', null, first)).json;
    assert.equal(prof.name, 'Cy Q');
    assert.equal(prof.sessions.length, 2);
    assert.equal(prof.sessions.filter((s) => s.current).length, 1);
    assert.equal((await call(t.base, 'POST', '/api/account/password', { current: 'wrong-one1', next: 'Another-pass9' }, first)).status, 400);
    assert.equal((await call(t.base, 'POST', '/api/account/password', { current: 'Str0ng-pass!', next: 'Another-pass9' }, first)).status, 200);
    assert.equal((await call(t.base, 'GET', '/api/state', null, second)).status, 401, 'password change ends other sessions');
    assert.equal((await call(t.base, 'GET', '/api/state', null, first)).status, 200);
    assert.equal((await call(t.base, 'POST', '/api/account/delete', { password: 'Another-pass9' }, first)).status, 400, 'needs the DELETE confirmation');
    assert.equal((await call(t.base, 'POST', '/api/account/delete', { password: 'Another-pass9', confirm: 'DELETE' }, first)).status, 200);
    assert.equal((await call(t.base, 'GET', '/api/state', null, first)).status, 401);
    assert.equal((await call(t.base, 'POST', '/api/auth/login', { identifier: 'cy@example.com', password: 'Another-pass9' })).status, 401);
  } finally { await t.stop(); }
});

test('invite code is required for email and Google signups', async () => {
  const idToken = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const fetchImpl = async (url, init) => ({ ok: true, json: async () => ({ id_token: idToken({ iss: 'https://accounts.google.com', aud: CLIENT, exp: Date.now() / 1000 + 600, sub: 'g-1', email: 'new@example.com', email_verified: true, name: 'New P' }) }) });
  const t = await boot({ signupCode: 'open-sesame' }, { fetchImpl });
  try {
    assert.equal((await call(t.base, 'POST', '/api/auth/register', { email: 'z@example.com', password: 'Str0ng-pass!' })).status, 403);
    const start = await fetch(`${t.base}/api/auth/google/start`, { redirect: 'manual' });
    const loc = new URL(start.headers.get('location'));
    const oauth = start.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('tf_oauth='));
    const state = loc.searchParams.get('state');
    const callback = await fetch(`${t.base}/api/auth/google/callback?code=abc&state=${state}`, { redirect: 'manual', headers: { cookie: oauth } });
    assert.match(callback.headers.get('location'), /auth-error/, 'a brand new Google account still needs the invite code');
    const start2 = await fetch(`${t.base}/api/auth/google/start?invite=open-sesame`, { redirect: 'manual' });
    const oauth2 = start2.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('tf_oauth='));
    const state2 = new URL(start2.headers.get('location')).searchParams.get('state');
    const done = await fetch(`${t.base}/api/auth/google/callback?code=abc&state=${state2}`, { redirect: 'manual', headers: { cookie: oauth2 } });
    assert.equal(done.headers.get('location'), '/');
    const sess = done.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('tf_session=') && c.length > 12);
    assert.ok(sess);
    assert.equal((await call(t.base, 'GET', '/api/auth/me', null, sess)).json.user.email, 'new@example.com');
  } finally { await t.stop(); }
});

test('Google sign-in is a real code flow: PKCE, bound state, checked claims; unconfirmed password accounts are not taken over', async () => {
  let sent;
  const claims = { iss: 'https://accounts.google.com', aud: CLIENT, exp: Date.now() / 1000 + 600, sub: 'g-9', email: 'dee@example.com', email_verified: true };
  const fetchImpl = async (url, init) => { sent = new URLSearchParams(init.body); return { ok: true, json: async () => ({ id_token: `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s` }) }; };
  const t = await boot({}, { fetchImpl });
  try {
    // Someone registers dee@ with a password but never confirms it.
    await call(t.base, 'POST', '/api/auth/register', { email: 'dee@example.com', password: 'Attacker-pass1' });
    const start = await fetch(`${t.base}/api/auth/google/start`, { redirect: 'manual' });
    const loc = new URL(start.headers.get('location'));
    assert.equal(loc.origin + loc.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(loc.searchParams.get('redirect_uri'), 'https://tf.example.com/api/auth/google/callback');
    assert.ok(!start.headers.get('location').includes('secret'), 'the client secret is never put in the address');
    const oauth = start.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('tf_oauth='));
    const state = loc.searchParams.get('state');
    // Another browser (no matching cookie) cannot finish this sign-in.
    const stolen = await fetch(`${t.base}/api/auth/google/callback?code=abc&state=${state}`, { redirect: 'manual' });
    assert.match(stolen.headers.get('location'), /auth-error/);
    const start2 = await fetch(`${t.base}/api/auth/google/start`, { redirect: 'manual' });
    const oauth2 = start2.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('tf_oauth='));
    const state2 = new URL(start2.headers.get('location')).searchParams.get('state');
    const ok = await fetch(`${t.base}/api/auth/google/callback?code=abc&state=${state2}`, { redirect: 'manual', headers: { cookie: oauth2 } });
    assert.equal(ok.headers.get('location'), '/');
    assert.equal(sent.get('client_secret'), 'secret');
    assert.ok(sent.get('code_verifier'));
    // The attacker's password no longer works on the account Google just verified.
    assert.equal((await call(t.base, 'POST', '/api/auth/login', { identifier: 'dee@example.com', password: 'Attacker-pass1' })).status, 401);
    // Tokens meant for another app are refused.
    claims.aud = 'someone-else.apps.googleusercontent.com';
    const start3 = await fetch(`${t.base}/api/auth/google/start`, { redirect: 'manual' });
    const oauth3 = start3.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('tf_oauth='));
    const state3 = new URL(start3.headers.get('location')).searchParams.get('state');
    const wrong = await fetch(`${t.base}/api/auth/google/callback?code=abc&state=${state3}`, { redirect: 'manual', headers: { cookie: oauth3 } });
    assert.match(wrong.headers.get('location'), /auth-error/);
  } finally { await t.stop(); }
});

test('hosted: platform work is refused until all three platform sign-ins exist, even with Claude connected', async () => {
  const t = await boot();
  try {
    const reg = await call(t.base, 'POST', '/api/auth/register', { email: 'pat@example.com', password: 'Str0ng-pass!', name: 'Pat' });
    const ver = await call(t.base, 'POST', '/api/auth/verify', { token: tokenFrom(t.mails[0]) });
    assert.ok(reg.status === 200 && ver.cookie);
    const state = await call(t.base, 'GET', '/api/state', null, ver.cookie);
    assert.equal(state.json.platformsReady, false);
    assert.equal(state.json.missingPlatforms.length, 3);
    for (const url of ['/api/chat', '/api/tasks/analyze-many', '/api/tasks/x/analyze', '/api/platforms/asana/read']) {
      const r = await call(t.base, 'POST', url, {}, ver.cookie);
      assert.equal(r.status, 403, url);
      assert.equal(r.json.code, 'platforms_required');
    }
  } finally { await t.stop(); }
});
