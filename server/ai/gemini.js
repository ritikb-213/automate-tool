import fs from 'node:fs';
import path from 'node:path';

/** Models tried in this order (the first that answers wins). GEMINI_MODEL can replace the list with one name or a comma-separated list. */
export const DEFAULT_GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
// A model that does not exist for this key, or whose free quota is used up, is skipped for the next one.
const SKIP_STATUS = new Set([400, 403, 404, 429, 500, 502, 503, 504]);

/** Answers chat messages: the quickest model, so a reply comes in seconds. */
const QUICK_MODEL = 'gemini-3.5-flash-lite';
// A model that has just failed for quota or outage is tried last for a while, so no request waits on it again.
const BUSY_STATUS = new Set([403, 404, 429, 500, 502, 503, 504]);
const REST_MS = 5 * 60_000;
// A used-up daily quota does not come back in minutes, so that model is left alone for longer.
const DAY_REST_MS = 60 * 60_000;

export const parseModels = (value) => {
  const list = String(value || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_GEMINI_MODELS;
};

/** Google Gemini (free tier works): the default engine, ready whenever a GEMINI_API_KEY is set. */
export function geminiProvider(config, { fetchImpl = fetch } = {}) {
  const models = parseModels(config.geminiModel);
  const key = () => config.geminiApiKey;
  const resting = new Map();
  return {
    name: 'Google Gemini',
    models,
    configured: () => !!key(),
    status: async () => ({ installed: true, signedIn: !!key(), method: key() ? 'Gemini API key' : '', model: models[0] }),
    async complete({ system, prompt, images = [], quick = false, light = false, deep = false }) {
      if (!key()) throw new Error('Gemini is not set up: add GEMINI_API_KEY (a free key from Google AI Studio) in the server\'s environment variables.');
      const parts = images.flatMap((img) => [
        { text: img.label },
        { inlineData: { mimeType: MIME[path.extname(img.file).toLowerCase()] || 'image/png', data: fs.readFileSync(img.file).toString('base64') } },
      ]);
      parts.push({ text: prompt });
      // Long thinking is most of the waiting. Chat uses the least, simple reading a little, and writing the code change
      // (deep) more, so the fix is right the first time.
      const bodyFor = (model, think) => JSON.stringify({
        systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }],
        generationConfig: { maxOutputTokens: 32768, temperature: 0.2, responseMimeType: 'application/json', ...(think && /^gemini-3/.test(model) ? { thinkingConfig: { thinkingLevel: quick && /lite/.test(model) ? 'minimal' : deep ? 'medium' : 'low' } } : {}) },
      });
      // The free daily allowance of the strongest models is very small, so simple work goes to the light model first.
      const wanted = (quick || light) && !config.geminiModel ? [QUICK_MODEL, ...models.filter((m) => m !== QUICK_MODEL)] : models;
      const rested = (m) => (resting.get(m) || 0) > Date.now();
      const order = [...wanted.filter((m) => !rested(m)), ...wanted.filter(rested)];
      let lastError;
      for (const model of order) {
        const send = async (think) => {
          const res = await fetchImpl(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key() }, body: bodyFor(model, think), signal: AbortSignal.timeout(quick || light ? 60_000 : 180_000) });
          return { res, data: await res.json().catch(() => ({})) };
        };
        let res;
        let data;
        try {
          ({ res, data } = await send(true));
          // A model that does not take a thinking level is asked again without one.
          if (res.status === 400 && /thinking/i.test(data.error?.message || '')) ({ res, data } = await send(false));
        } catch (err) { lastError = new Error(`Gemini could not be reached (${err.message})`); continue; }
        if (!res.ok) {
          if (BUSY_STATUS.has(res.status)) resting.set(model, Date.now() + (res.status === 429 && /per ?day/i.test(JSON.stringify(data.error || '')) ? DAY_REST_MS : REST_MS));
          lastError = new Error(`Gemini ${res.status}: ${data.error?.message || 'request failed'}`);
          if (SKIP_STATUS.has(res.status)) continue;
          throw lastError;
        }
        const candidate = data.candidates?.[0];
        const text = (candidate?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
        if (candidate?.finishReason === 'MAX_TOKENS') throw new Error('The AI answer was cut off. Split the task into smaller tasks.');
        if (!text.trim()) { lastError = new Error(`Gemini returned no answer${data.promptFeedback?.blockReason ? ` (blocked: ${data.promptFeedback.blockReason})` : ''}`); continue; }
        return text;
      }
      throw lastError || new Error('Gemini did not answer');
    },
  };
}
