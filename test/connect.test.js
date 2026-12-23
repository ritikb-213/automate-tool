import test from 'node:test';
import assert from 'node:assert/strict';
import { createPairing } from '../server/auth/pairing.js';
import { siteState } from '../server/browser/siteState.js';
import { copiedCode } from '../tools/connect.mjs';

test('a connect code works once and only for the person who made it', () => {
  const pairing = createPairing();
  const first = pairing.create('u1', 'opusmaker');
  const code = pairing.create('u1', 'opusmaker');
  assert.equal(pairing.peek(first), null, 'a newer code replaces the old one');
  assert.deepEqual([pairing.peek(code).userId, pairing.peek(code).key], ['u1', 'opusmaker']);
  assert.ok(pairing.take(code));
  assert.equal(pairing.take(code), null);
  assert.equal(pairing.peek('guess'), null);
});

test('only the platform site is kept from what a browser saved', () => {
  const kept = siteState({
    cookies: [{ name: 'a', domain: '.opusmarker.com' }, { name: 'b', domain: 'app.opusmarker.com' }, { name: 'g', domain: '.google.com' }, { name: 'x', domain: 'notopusmarker.com' }],
    origins: [{ origin: 'https://opusmarker.com', localStorage: [] }, { origin: 'https://accounts.google.com', localStorage: [] }],
  }, 'https://opusmarker.com/');
  assert.deepEqual(kept.cookies.map((c) => c.name), ['a', 'b']);
  assert.equal(kept.origins.length, 1);
});

test('the code is taken from the clipboard only when it looks like one', () => {
  const code = createPairing().create('u1', 'opusmaker');
  assert.equal(copiedCode(() => `${code}\r\n`), code);
  assert.equal(copiedCode(() => 'some other copied text'), '');
  assert.equal(copiedCode(() => { throw new Error('no clipboard'); }), '');
});
