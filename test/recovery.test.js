import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUserAuth } from '../server/auth/users.js';

const PW = 'N3w-password!';
const ctx = { ip: '1' };
/** Signs "a browser" in and returns the request it would send next time. */
function remember(auth, id) {
  let cookie = '';
  auth.trustDevice({ append: (_, v) => { cookie = v.split(';')[0]; } }, id, { headers: {} });
  return { headers: { cookie } };
}

test('a reset code is given only to a remembered browser, and works once', async () => {
  const auth = createUserAuth(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-code-')));
  const { user } = await auth.register({ email: 'sam@example.com', password: 'Str0ng-pass!' }, ctx);
  const mine = remember(auth, user.id);
  const stranger = { headers: {} };
  assert.equal(auth.deviceCode('sam@example.com', stranger, ctx), null);
  assert.equal(auth.deviceCode('nobody@example.com', mine, ctx), null);
  const code = auth.deviceCode('sam@example.com', mine, ctx);
  assert.match(code, /^\d{6}$/);
  const input = { email: 'sam@example.com', code, password: PW };
  await assert.rejects(auth.deviceReset(input, stranger, ctx), /expired/);
  await auth.deviceReset(input, mine, ctx);
  await assert.rejects(auth.deviceReset(input, mine, ctx), /expired/);
  assert.ok(await auth.login({ identifier: 'sam@example.com', password: PW }, ctx));
  assert.equal(auth.deviceCode('sam@example.com', mine, ctx), null);
});

test('wrong codes run out and old codes expire', async (t) => {
  const auth = createUserAuth(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-code-')));
  const { user } = await auth.register({ email: 'sam@example.com', password: 'Str0ng-pass!' }, ctx);
  const mine = remember(auth, user.id);
  const code = auth.deviceCode('sam@example.com', mine, ctx);
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await assert.rejects(auth.deviceReset({ email: 'sam@example.com', code: wrong, password: PW }, mine, ctx), /not right/);
  await assert.rejects(auth.deviceReset({ email: 'sam@example.com', code, password: PW }, mine, ctx), /expired/);
  const next = auth.deviceCode('sam@example.com', mine, ctx);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 6 * 60_000 });
  await assert.rejects(auth.deviceReset({ email: 'sam@example.com', code: next, password: PW }, mine, ctx), /expired/);
});
