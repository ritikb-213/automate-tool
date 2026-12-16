import Anthropic from '@anthropic-ai/sdk';

// The key always comes from the visitor's own session; server environment credentials are never used.
export const client = (apiKey) => new Anthropic({ apiKey, authToken: null, maxRetries: 1 });

export function describeError(err) {
  const status = err?.status;
  if (status === 401) return 'Claude did not accept this API key. Connect again with a valid key.';
  if (status === 403) return 'This API key is not allowed to do that. Check its permissions in the Claude Console.';
  if (status === 429) return 'Rate limit reached. Wait a minute and try again.';
  if (status === 413) return 'This chat has become too large. Start a new chat.';
  if (status === 529) return 'Claude is busy right now. Please try again shortly.';
  if (status === 400 && /credit balance/i.test(err.message)) return 'Your Claude Console account has no credit. Add credit, then try again.';
  if (status) return `Claude returned an error (${status}). ${String(err.error?.error?.message || '').slice(0, 300)}`;
  return 'Could not reach Claude. Check your internet connection.';
}
