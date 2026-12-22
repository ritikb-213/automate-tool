import fs from 'node:fs';
import path from 'node:path';

/** Models tried in this order (the first that answers wins). GEMINI_MODEL can replace the list with one name or a comma-separated list. */
export const DEFAULT_GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'];
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
// A model that does not exist for this key, or whose free quota is used up, is skipped for the next one.
const SKIP_STATUS = new Set([400, 403, 404, 429, 500, 502, 503, 504]);

export const parseModels = (value) => {
  const list = String(value || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_GEMINI_MODELS;
};

/** Google Gemini (free tier works): the default engine, ready whenever a GEMINI_API_KEY is set. */
export function geminiProvider(config, { fetchImpl = fetch } = {}) {
  const models = parseModels(config.geminiModel);
  const key = () => config.geminiApiKey;
  return {
    name: 'Google Gemini',
    models,
    configured: () => !!key(),
    status: async () => ({ installed: true, signedIn: !!key(), method: key() ? 'Gemini API key' : '', model: models[0] }),
    async complete({ system, prompt, images = [] }) {
      if (!key()) throw new Error('Gemini is not set up: add GEMINI_API_KEY (a free key from Google AI Studio) in the server\'s environment variables.');
      const parts = images.flatMap((img) => [
        { text: img.label },
        { inlineData: { mimeType: MIME[path.extname(img.file).toLowerCase()] || 'image/png', data: fs.readFileSync(img.file).toString('base64') } },
      ]);
      parts.push({ text: prompt });
      const body = JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: 32768, temperature: 0.2 } });
      let lastError;
      for (const model of models) {
        let res;
        try {
          res = await fetchImpl(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key() }, body, signal: AbortSignal.timeout(5 * 60_000) });
        } catch (err) { lastError = new Error(`Gemini could not be reached (${err.message})`); continue; }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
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
