import test from 'node:test';
import assert from 'node:assert/strict';
import { geminiProvider } from '../server/ai/gemini.js';

const answer = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), { status: 200 });

test('chat uses the quick model with the least thinking, ticket work a low level', async () => {
  const calls = [];
  const gemini = geminiProvider({ geminiApiKey: 'k' }, { fetchImpl: async (url, o) => { calls.push([url.match(/models\/([^:]+)/)[1], JSON.parse(o.body).generationConfig.thinkingConfig?.thinkingLevel]); return answer(); } });
  await gemini.complete({ system: 's', prompt: 'p', quick: true });
  await gemini.complete({ system: 's', prompt: 'p' });
  assert.deepEqual(calls, [['gemini-3.5-flash-lite', 'minimal'], ['gemini-3.8-flash', 'low']]);
});

test('a model that is out of quota is not tried first again, and a refused thinking level is dropped', async () => {
  const calls = [];
  const gemini = geminiProvider({ geminiApiKey: 'k' }, { fetchImpl: async (url, o) => {
    const model = url.match(/models\/([^:]+)/)[1];
    const think = !!JSON.parse(o.body).generationConfig.thinkingConfig;
    calls.push(`${model}${think ? '+t' : ''}`);
    if (model === 'gemini-3.8-flash') return new Response('{}', { status: 429 });
    if (think) return new Response(JSON.stringify({ error: { message: 'thinking level is not supported' } }), { status: 400 });
    return answer();
  } });
  await gemini.complete({ system: 's', prompt: 'p' });
  await gemini.complete({ system: 's', prompt: 'p' });
  assert.deepEqual(calls, ['gemini-3.8-flash+t', 'gemini-3.6-flash+t', 'gemini-3.6-flash', 'gemini-3.6-flash+t', 'gemini-3.6-flash']);
});

test('simple reading uses the light model, code changes go to the strongest model, a used-up day is not retried', async () => {
  const calls = [];
  const gemini = geminiProvider({ geminiApiKey: 'k' }, { fetchImpl: async (url, o) => {
    const config = JSON.parse(o.body).generationConfig;
    const model = url.match(/models\/([^:]+)/)[1];
    calls.push([model, config.thinkingConfig?.thinkingLevel]);
    assert.equal(config.responseMimeType, 'application/json');
    if (model === 'gemini-3.8-flash') return new Response(JSON.stringify({ error: { details: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] } }), { status: 429 });
    return answer();
  } });
  await gemini.complete({ system: 's', prompt: 'p', light: true });
  await gemini.complete({ system: 's', prompt: 'p' });
  const later = Date.now;
  Date.now = () => later() + 10 * 60_000;
  try { await gemini.complete({ system: 's', prompt: 'p' }); } finally { Date.now = later; }
  assert.deepEqual(calls, [['gemini-3.5-flash-lite', 'low'], ['gemini-3.8-flash', 'low'], ['gemini-3.6-flash', 'low'], ['gemini-3.6-flash', 'low']]);
});

test('nothing asks the AI for long thinking', async () => {
  const levels = [];
  const gemini = geminiProvider({ geminiApiKey: 'k' }, { fetchImpl: async (url, o) => { levels.push(JSON.parse(o.body).generationConfig.thinkingConfig.thinkingLevel); return answer(); } });
  await gemini.complete({ system: 's', prompt: 'p' });
  assert.deepEqual(levels, ['low']);
});
