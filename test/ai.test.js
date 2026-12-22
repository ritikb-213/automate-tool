import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { geminiProvider, parseModels, DEFAULT_GEMINI_MODELS } from '../server/ai/gemini.js';
import { createAiRouter } from '../server/ai/provider.js';
import { createApp } from '../server/app.js';

const reply = (text) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }) });
const fail = (status, message) => ({ ok: false, status, json: async () => ({ error: { message } }) });
const fake = (name, answer, error) => ({ name, status: async () => ({ signedIn: true }), configured: () => true, models: ['m'], complete: async () => { if (error) throw new Error(error); return answer; } });

test('gemini: sends the key in a header, answers, and skips a missing or exhausted model', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, key: init.headers['x-goog-api-key'], body: JSON.parse(init.body) });
    return calls.length === 1 ? fail(404, 'model not found') : calls.length === 2 ? fail(429, 'quota') : reply('{"ok":true}');
  };
  const g = geminiProvider({ geminiApiKey: 'k-123' }, { fetchImpl });
  assert.equal(await g.complete({ system: 'sys', prompt: 'hi' }), '{"ok":true}');
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.key === 'k-123' && !c.url.includes('k-123')), 'the key is never in the address');
  assert.deepEqual(calls.map((c) => c.url.match(/models\/([^:]+)/)[1]), DEFAULT_GEMINI_MODELS.slice(0, 3));
  assert.equal(calls[0].body.systemInstruction.parts[0].text, 'sys');
});

test('gemini: no key gives a clear message; GEMINI_MODEL replaces the list', async () => {
  const g = geminiProvider({ geminiApiKey: '' });
  assert.equal(g.configured(), false);
  await assert.rejects(g.complete({ system: 's', prompt: 'p' }), /GEMINI_API_KEY/);
  assert.deepEqual(parseModels('a, b'), ['a', 'b']);
});

test('router: Gemini answers by default, Claude is the backup, and either alone is enough', async () => {
  const gemini = fake('Google Gemini', 'from gemini');
  const claude = fake('Claude', 'from claude');
  let claudeOn = true;
  const mk = (over = {}) => createAiRouter({ claude, gemini, claudeUsable: async () => claudeOn, ...over });
  assert.equal(await mk().complete({}), 'from gemini');
  assert.equal(await mk({ preferred: () => 'claude' }).complete({}), 'from claude');
  const broken = createAiRouter({ claude, gemini: fake('Google Gemini', '', 'Gemini 429: quota'), claudeUsable: async () => true });
  assert.equal(await broken.complete({}), 'from claude');
  assert.equal((await broken.info()).fellBack, true);
  claudeOn = false; // Claude disconnected: Gemini carries on
  assert.equal(await mk().complete({}), 'from gemini');
  const noKey = createAiRouter({ claude, gemini: { ...gemini, configured: () => false }, claudeUsable: async () => true });
  assert.equal(await noKey.complete({}), 'from claude');
  const none = createAiRouter({ claude, gemini: { ...gemini, configured: () => false }, claudeUsable: async () => false });
  assert.equal((await none.info()).ready, false);
  await assert.rejects(none.complete({}), /No AI engine is ready/);
  const both = createAiRouter({ claude: fake('Claude', '', 'c down'), gemini: fake('Google Gemini', '', 'g down'), claudeUsable: async () => true });
  await assert.rejects(both.complete({}), /g down.*c down/);
});

test('app: with Claude signed out, the state reports Gemini as the ready engine', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-ai-'));
  const config = { dataDir: path.join(dir, 's'), projectsDir: path.join(dir, 'p'), backupDir: path.join(dir, 'b'), port: 0, aiModel: 'x', vscodePath: '' };
  const claude = { name: 'Claude', status: async () => ({ installed: true, signedIn: false }), complete: async () => { throw new Error('should not run'); } };
  const { app, close } = createApp(config, { provider: claude, gemini: fake('Google Gemini', 'ok'), signInBrowser: async () => {} });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const state = await (await fetch(`http://127.0.0.1:${server.address().port}/api/state`)).json();
    assert.equal(state.ai.ready, true);
    assert.equal(state.ai.active, 'Google Gemini');
    assert.equal(state.claude.connected, false);
  } finally { server.close(); await close(); }
});

test('router: the Claude sign-in check is shared and kept briefly, and dropped on sign-in or out', async () => {
  let asked = 0;
  const claude = { name: 'Claude', status: async () => { asked += 1; await new Promise((r) => setTimeout(r, 20)); return { signedIn: false }; }, signIn: async () => {}, signOut: async () => {} };
  const router = createAiRouter({ claude, gemini: fake('G', 'x'), claudeUsable: async (st) => !!(await st()).signedIn, statusTtlMs: 60_000 });
  await Promise.all([router.status(), router.status(), router.info(), router.info()]);
  assert.equal(asked, 1, 'parallel asks share one check');
  await router.info();
  assert.equal(asked, 1, 'a recent answer is reused');
  await router.signOut();
  await router.status();
  assert.equal(asked, 2, 'signing in or out drops the saved answer');
});
