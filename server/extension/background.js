// Runs inside the person's own browser. It reads the sign-in of one supported site, only when their TaskFixer page asks,
// and sends it to their TaskFixer account with the one-time code that page made. Nothing else is read.
importScripts('config.js'); // TASKFIXER (address) and SITES, written by the server that gave you this extension

const LOGIN_PATH = /\/(-\/)?(log-?in|sign-?in|sign-?up|register|forgot-password)(\/|\.|$)/i;

async function post(route, body) {
  const res = await fetch(`${TASKFIXER}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `TaskFixer answered ${res.status}. Try again.`);
  return data;
}

async function signedIn(site) {
  const res = await fetch(`${site.origin}${site.session || site.page}`, { credentials: 'include', cache: 'no-store' });
  if (site.session) {
    const body = await res.json().catch(() => null);
    return !!(body && (body.user || body.session));
  }
  return res.ok && !LOGIN_PATH.test(new URL(res.url).pathname);
}

const SAME_SITE = { strict: 'Strict', lax: 'Lax', no_restriction: 'None' };

async function connect({ code, openLogin }) {
  const { key, name } = await post('/api/connect/info', { code });
  const site = SITES[key];
  if (!site) throw new Error(`${name} is not supported by this extension. Download the newest one from TaskFixer.`);
  if (!(await signedIn(site))) {
    if (openLogin) await chrome.tabs.create({ url: site.login });
    return { status: 'signin_needed' };
  }
  const cookies = (await chrome.cookies.getAll({ domain: site.domain })).map((c) => ({
    name: c.name, value: c.value, domain: c.domain, path: c.path, httpOnly: c.httpOnly, secure: c.secure,
    expires: c.session ? -1 : c.expirationDate, sameSite: SAME_SITE[c.sameSite] || 'Lax',
  }));
  const tabs = await chrome.tabs.query({ url: `${new URL(site.origin).protocol}//${new URL(site.origin).hostname}/*` });
  const at = tabs.map((t) => t.url).find((u) => { const p = new URL(u).pathname; return p !== '/' && !LOGIN_PATH.test(p); }) || '';
  const result = await post('/api/connect/upload', { code, state: { cookies, origins: [] }, at });
  return result.connected ? { status: 'connected' } : { status: 'failed', message: result.message };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  // Only the TaskFixer page this extension was made for may ask.
  if (sender.id !== chrome.runtime.id || new URL(sender.url || 'about:blank').origin !== TASKFIXER) return false;
  connect(message).then(reply, (err) => reply({ status: 'failed', message: err.message }));
  return true;
});
