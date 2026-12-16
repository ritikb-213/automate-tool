import { runTool } from './tools.js';

const MAX_STEPS = 15;

async function callModel(messages, model, signal, onText) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-taskfixer': '1' },
    body: JSON.stringify({ messages, model }),
    signal,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let final = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines.filter(Boolean)) {
      const event = JSON.parse(line);
      if (event.type === 'text') onText(event.text);
      if (event.type === 'error') throw new Error(event.error);
      if (event.type === 'message') final = event;
    }
  }
  if (!final) throw new Error('The reply was interrupted. Please try again.');
  return final;
}

/**
 * Talks to Claude until it stops asking for tools. Returns the new API history;
 * the caller keeps the old one if this throws, so history is never left half finished.
 */
export async function runTurn({ history, userContent, project, model, signal, emit }) {
  const messages = [...history, { role: 'user', content: userContent }];
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const reply = await callModel(messages, model, signal, (text) => emit({ type: 'text', text, step }));
    if (reply.stopReason === 'refusal') throw new Error('Claude declined this request.');
    messages.push({ role: 'assistant', content: reply.content });
    const calls = reply.content.filter((c) => c.type === 'tool_use');
    if (!calls.length) {
      if (reply.stopReason === 'max_tokens') emit({ type: 'note', text: 'The reply was cut off. Ask Claude to continue.' });
      return messages;
    }
    const results = [];
    for (const call of calls) {
      if (reply.stopReason === 'max_tokens') {
        results.push({ type: 'tool_result', tool_use_id: call.id, content: 'Cut off before completion. Use a smaller change.', is_error: true });
        continue;
      }
      try {
        const out = await runTool(project, call.name, call.input);
        emit({ type: 'activity', text: out.label });
        if (out.proposal) emit({ type: 'proposal', proposal: out.proposal });
        results.push({ type: 'tool_result', tool_use_id: call.id, content: out.result });
      } catch (err) {
        results.push({ type: 'tool_result', tool_use_id: call.id, content: err.message, is_error: true });
      }
      if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
    }
    messages.push({ role: 'user', content: results });
  }
  emit({ type: 'note', text: 'Claude used many steps. Ask it to continue if needed.' });
  messages.push({ role: 'assistant', content: [{ type: 'text', text: 'I paused after many steps.' }] });
  return messages;
}
