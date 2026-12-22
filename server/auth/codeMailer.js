/*
 * Sends password codes through the owner's own Google Apps Script (tools/gmail-reset-mailer.gs) over HTTPS.
 * This works on hosts that block the mail ports. Without both settings it is off.
 */
export function createCodeMailer({ url = '', key = '', fetchImpl = fetch } = {}) {
  const address = String(url).trim();
  const secret = String(key).trim();
  // Only Google's script address is accepted, so the key and codes cannot be sent anywhere else by a typo.
  if (!/^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[\w-]+\/exec$/.test(address) || secret.length < 24) return null;
  return {
    async send(to, code) {
      const res = await fetchImpl(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: secret, to, code }), signal: AbortSignal.timeout(20_000) });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok || !answer.ok) throw new Error(`The mail script did not send (${answer.error || `HTTP ${res.status}`})`);
    },
  };
}
