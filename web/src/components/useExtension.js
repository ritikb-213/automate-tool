import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

/** Sends one message to the TaskFixer Connect extension; answers null when it is not installed. */
function ask(message, timeout) {
  return new Promise((resolve) => {
    const id = Math.random().toString(36).slice(2);
    let timer;
    const listen = (event) => {
      if (event.source !== window || event.data?.from !== 'taskfixer-extension' || event.data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener('message', listen);
      resolve(event.data);
    };
    timer = setTimeout(() => { window.removeEventListener('message', listen); resolve(null); }, timeout);
    window.addEventListener('message', listen);
    window.postMessage({ from: 'taskfixer-page', id, ...message }, window.location.origin);
  });
}

export default function useExtension({ platformKey, address, reload, connected, expired, enabled }) {
  const [state, setState] = useState({ missing: false, waiting: false, error: '' });
  const alive = useRef(true);
  const busy = useRef(false);
  const tried = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const run = useCallback(async (openLogin) => {
    if (busy.current) return;
    busy.current = true;
    try {
      if (!(await ask({ type: 'ping' }, 1000))) { if (openLogin) setState({ missing: true, waiting: false, error: '' }); return; }
      const { code } = await api(`/platforms/${platformKey}/pair`, { url: address });
      const stop = Date.now() + 9 * 60_000;
      let open = openLogin;
      while (alive.current && Date.now() < stop) {
        const result = await ask({ type: 'connect', code, openLogin: open }, 90_000);
        open = false;
        if (result?.status !== 'signin_needed') {
          setState({ missing: false, waiting: false, error: result?.status === 'connected' ? '' : result?.message || 'The extension did not answer. Try again.' });
          await reload();
          return;
        }
        if (!openLogin) return;
        setState({ missing: false, waiting: true, error: '' });
        await new Promise((r) => setTimeout(r, 4000));
      }
      setState({ missing: false, waiting: false, error: 'No sign-in was seen. Press Connect to try again.' });
    } catch (err) {
      setState({ missing: false, waiting: false, error: err.message });
    } finally { busy.current = false; }
  }, [platformKey, address, reload]);

  // An expired sign-in is renewed without a click when this browser is still signed in to the site.
  useEffect(() => {
    if (!enabled || connected || !expired || tried.current) return;
    tried.current = true;
    run(false);
  }, [enabled, connected, expired, run]);

  return { ...state, connect: () => run(true) };
}
