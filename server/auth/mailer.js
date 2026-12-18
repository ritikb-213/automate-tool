/**
 * Sends account emails (verification, password reset) through Resend's HTTPS API, so no extra package is needed.
 * Set RESEND_API_KEY and MAIL_FROM on the server. Without them, email features are off and the app says so.
 */
export function createMailer({ apiKey = '', from = '', fetchImpl = fetch } = {}) {
  const enabled = !!(apiKey && from);
  return {
    enabled,
    async send({ to, subject, text, html }) {
      if (!enabled) throw new Error('Email is not set up on this server');
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, text, html }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`The email could not be sent (${res.status})`);
    },
  };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function emailTemplate({ heading, intro, button, link, outro }) {
  const text = `${heading}\n\n${intro}\n\n${link}\n\n${outro}`;
  const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#111827">
<h2 style="margin:0 0 12px">${esc(heading)}</h2><p style="line-height:1.5">${esc(intro)}</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#625bf6;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">${esc(button)}</a></p>
<p style="color:#6b7280;font-size:13px;line-height:1.5">If the button does not work, copy this address into your browser:<br>${esc(link)}</p>
<p style="color:#6b7280;font-size:13px">${esc(outro)}</p></div>`;
  return { text, html };
}
