import test from 'node:test';
import assert from 'node:assert/strict';
import { createPairing } from '../server/auth/pairing.js';
import { siteState } from '../server/browser/siteState.js';
import { extensionFiles, zip } from '../server/extension/package.js';
import { PLATFORMS } from '../server/platforms/platforms.js';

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

test('the extension is made for the server it comes from and can read only the supported sites', () => {
  const files = extensionFiles('https://tf.example.com', PLATFORMS);
  const manifest = JSON.parse(files['manifest.json']);
  assert.deepEqual(manifest.permissions, ['cookies']);
  assert.deepEqual(manifest.content_scripts[0].matches, ['https://tf.example.com/*']);
  assert.ok(manifest.host_permissions.every((h) => /opusmarker\.com|asana\.com|tf\.example\.com/.test(h)));
  assert.match(files['config.js'], /"https:\/\/tf\.example\.com"/);
  assert.equal(zip(files).subarray(0, 2).toString(), 'PK');
});
