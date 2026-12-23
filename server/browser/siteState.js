/** The part of a browser's saved state that belongs to one website. Nothing else (such as a Google sign-in) is kept. */
export function siteState(state, address) {
  const base = new URL(address).hostname.replace(/^(www|app)\./, '');
  const ours = (host) => host === base || host.endsWith(`.${base}`);
  const cookies = (Array.isArray(state?.cookies) ? state.cookies : []).filter((c) => c && typeof c.name === 'string' && ours(String(c.domain || '').replace(/^\./, '')));
  const origins = (Array.isArray(state?.origins) ? state.origins : []).filter((o) => {
    try { return ours(new URL(o.origin).hostname) && Array.isArray(o.localStorage); } catch { return false; }
  });
  return { cookies, origins };
}
