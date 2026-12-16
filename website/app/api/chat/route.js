import { client, describeError } from '@/lib/server/anthropic';
import { clearKey, readKey, sameOrigin } from '@/lib/server/session';
import { SYSTEM, TOOLS } from '@/lib/server/prompt';
import { DEFAULT_MODEL, MODELS } from '@/lib/models';

export const runtime = 'nodejs';
export const maxDuration = 300;
const MAX_BODY = 4_400_000; // Vercel rejects requests over 4.5 MB

/** One model turn, streamed as one JSON object per line. Tools run in the browser, next to the files. */
export async function POST(request) {
  if (!sameOrigin(request)) return Response.json({ error: 'Request refused' }, { status: 403 });
  const apiKey = await readKey();
  if (!apiKey) return Response.json({ error: 'Connect Claude first.' }, { status: 401 });

  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ error: 'This chat has become too large. Start a new chat.' }, { status: 413 });
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: 'Invalid request' }, { status: 400 });
  }
  if (!Array.isArray(body.messages) || !body.messages.length) return Response.json({ error: 'Invalid request' }, { status: 400 });
  const model = MODELS.some((m) => m.id === body.model) ? body.model : DEFAULT_MODEL;

  const stream = client(apiKey).messages.stream(
    { model, max_tokens: 32000, system: SYSTEM, tools: TOOLS, messages: body.messages, cache_control: { type: 'ephemeral' } },
    { signal: request.signal },
  );

  // Wait for the first event so key and billing problems become a proper error status.
  const iterator = stream[Symbol.asyncIterator]();
  let first;
  try {
    first = await iterator.next();
  } catch (err) {
    if (err?.status === 401) await clearKey();
    return Response.json({ error: describeError(err) }, { status: err?.status || 502 });
  }

  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    async start(controller) {
      const send = (data) => controller.enqueue(encoder.encode(`${JSON.stringify(data)}\n`));
      const forward = (event) => {
        if (event?.type === 'content_block_delta' && event.delta.type === 'text_delta') send({ type: 'text', text: event.delta.text });
      };
      try {
        for (let item = first; !item.done; item = await iterator.next()) forward(item.value);
        const message = await stream.finalMessage();
        send({ type: 'message', content: message.content, stopReason: message.stop_reason, usage: message.usage });
      } catch (err) {
        send({ type: 'error', error: describeError(err) });
      }
      controller.close();
    },
    cancel() {
      stream.abort();
    },
  }), { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } });
}
