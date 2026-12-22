import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUserAuth } from '../server/auth/users.js';

const make = () => createUserAuth(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-rc-')));

test('a recovery code resets a forgotten password once, and only with the right email', async () => {
  const auth = make();
  const { recoveryCode } = await auth.register({ email: 'sam@example.com', password: 'Str0ng-pass!' }, { ip: '1' });
  assert.match(recoveryCode, /^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);
  await assert.rejects(auth.recover({ email: 'sam@example.com', code: 'AAAA-AAAA-AAAA-AAAA', password: 'N3w-password!' }, { ip: '1' }), /do not match/);
  await assert.rejects(auth.recover({ email: 'other@example.com', code: recoveryCode, password: 'N3w-password!' }, { ip: '1' }), /do not match/);
  const next = await auth.recover({ email: 'sam@example.com', code: recoveryCode.toLowerCase(), password: 'N3w-password!' }, { ip: '1' });
  assert.notEqual(next.recoveryCode, recoveryCode);
  assert.ok(await auth.login({ identifier: 'sam@example.com', password: 'N3w-password!' }, { ip: '1' }));
  await assert.rejects(auth.login({ identifier: 'sam@example.com', password: 'Str0ng-pass!' }, { ip: '1' }), /not correct/);
  await assert.rejects(auth.recover({ email: 'sam@example.com', code: recoveryCode, password: 'An0ther-pass!' }, { ip: '1' }), /do not match/);
});

test('making a new code needs the password, and guessing is limited', async () => {
  const auth = make();
  const { user } = await auth.register({ email: 'lee@example.com', password: 'Str0ng-pass!' }, { ip: '2' });
  await assert.rejects(auth.makeRecoveryCode(user.id, 'wrong'), /not right/);
  assert.ok((await auth.makeRecoveryCode(user.id, 'Str0ng-pass!')).recoveryCode);
  const guess = () => auth.recover({ email: 'lee@example.com', code: 'AAAA', password: 'N3w-password!' }, { ip: '3' });
  for (let i = 0; i < 5; i += 1) await assert.rejects(guess(), /do not match/);
  await assert.rejects(guess(), /Too many/);
});

test('the owner code resets any account, only when it is long enough, and never replaces the person\'s own code', async () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tf-own-'));
  const short = createUserAuth(dir(), { ownerResetCode: 'short' });
  assert.equal(short.ownerReset, false);
  await short.register({ email: 'a@example.com', password: 'Str0ng-pass!' }, { ip: '1' });
  await assert.rejects(short.recover({ email: 'a@example.com', code: 'short', password: 'N3w-password!' }, { ip: '1' }), /do not match/);

  const secret = 'owner-Secret-0123456789';
  const auth = createUserAuth(dir(), { ownerResetCode: secret });
  const { recoveryCode } = await auth.register({ email: 'sam@example.com', password: 'Str0ng-pass!' }, { ip: '2' });
  await assert.rejects(auth.recover({ email: 'sam@example.com', code: secret.toLowerCase(), password: 'N3w-password!' }, { ip: '2' }), /do not match/);
  await assert.rejects(auth.recover({ email: 'nobody@example.com', code: secret, password: 'N3w-password!' }, { ip: '2' }), /do not match/);
  const done = await auth.recover({ email: 'sam@example.com', code: secret, password: 'N3w-password!' }, { ip: '2' });
  assert.equal(done.recoveryCode, undefined);
  assert.ok(await auth.login({ identifier: 'sam@example.com', password: 'N3w-password!' }, { ip: '2' }));
  assert.ok((await auth.recover({ email: 'sam@example.com', code: recoveryCode, password: 'An0ther-pass!' }, { ip: '2' })).recoveryCode);
});
