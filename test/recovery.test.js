import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUserAuth } from '../server/auth/users.js';

const make = (options) => createUserAuth(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-pk-')), { publicUrl: 'https://tf.example.com', ...options });

test('a passkey reset needs a fresh challenge and a passkey on that account, and reveals nothing about accounts', async () => {
  const auth = make();
  const { user } = await auth.register({ email: 'sam@example.com', password: 'Str0ng-pass!' }, { ip: '1' });
  const options = await auth.passkeyResetOptions({ ip: '1' });
  assert.equal(options.rpId, 'tf.example.com');
  assert.equal(options.userVerification, 'required');
  assert.ok(!options.allowCredentials?.length);
  const fake = (challenge) => ({ id: 'nope', response: { clientDataJSON: Buffer.from(JSON.stringify({ challenge })).toString('base64url') } });
  for (const email of ['sam@example.com', 'nobody@example.com']) {
    const { challenge } = await auth.passkeyResetOptions({ ip: '1' });
    await assert.rejects(auth.passkeyReset({ email, password: 'N3w-password!', response: fake(challenge) }, { ip: '1' }), /does not match/);
    await assert.rejects(auth.passkeyReset({ email, password: 'N3w-password!', response: fake(challenge) }, { ip: '1' }), /already used/);
  }
  await assert.rejects(auth.passkeyReset({ email: 'sam@example.com', password: 'N3w-password!', response: fake('made-up') }, { ip: '1' }), /expired/);
  await assert.rejects(auth.passkeyOptions(user.id, 'wrong', { ip: '1' }), /not right/);
  assert.ok(await auth.login({ identifier: 'sam@example.com', password: 'Str0ng-pass!' }, { ip: '1' }));
});

test('the owner reset exists only with a long code', async () => {
  const off = make({ ownerResetCode: 'short' });
  assert.equal(off.ownerReset, false);
  await assert.rejects(off.ownerResetPassword({ email: 'a@example.com', code: 'short', password: 'N3w-password!' }, { ip: '1' }), /not set up/);
  const on = make({ ownerResetCode: 'owner-Secret-0123456789' });
  await on.register({ email: 'a@example.com', password: 'Str0ng-pass!' }, { ip: '1' });
  await assert.rejects(on.ownerResetPassword({ email: 'a@example.com', code: 'wrong', password: 'N3w-password!' }, { ip: '1' }), /do not match/);
  await on.ownerResetPassword({ email: 'a@example.com', code: 'owner-Secret-0123456789', password: 'N3w-password!' }, { ip: '1' });
  assert.ok(await on.login({ identifier: 'a@example.com', password: 'N3w-password!' }, { ip: '1' }));
});
