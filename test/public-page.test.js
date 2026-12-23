import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicPage, signedInAddress } from '../server/app.js';

const page = (over) => ({ url: 'https://site.example/', text: 'Track tasks', needsSignIn: false, links: [{ href: 'https://site.example/login', text: 'Log In' }], ...over });

test('a public home page is not taken as proof of a sign-in', () => {
  assert.equal(isPublicPage(page()), true);
  assert.equal(isPublicPage(page({ url: 'https://site.example/tasks', links: [] })), false);
  assert.equal(isPublicPage(page({ text: 'My tasks. Sign out' })), false);
  assert.equal(isPublicPage(page({ needsSignIn: true })), false);
  assert.equal(isPublicPage(page({ links: [{ href: 'https://other.example/login', text: 'Partner login' }] })), false);
});

test('the page reached after signing in replaces a bare home address, and nothing else', () => {
  const home = 'https://site.example/';
  assert.equal(signedInAddress(home, 'https://site.example/tasks'), 'https://site.example/tasks');
  assert.equal(signedInAddress(home, 'https://app.site.example/inbox'), 'https://app.site.example/inbox');
  for (const other of [home, 'https://site.example/login', 'https://elsewhere.example/tasks', 'https://site.example.evil.test/tasks', 'https://site.example/x?token=1', 'about:blank', '']) assert.equal(signedInAddress(home, other), '', other);
  assert.equal(signedInAddress('https://site.example/project/7', 'https://site.example/tasks'), '');
});
