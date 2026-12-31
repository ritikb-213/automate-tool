import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Monitor, RotateCw, Smartphone, Tablet } from 'lucide-react';
import { api } from '../api.js';

const SIZES = [['desktop', Monitor], ['tablet', Tablet], ['mobile', Smartphone]];
const SPECIAL = ['Enter', 'Backspace', 'Tab', 'Delete', 'Escape', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

/** An address on the person's own computer, such as http://localhost:5173. */
const LOCAL = /^\s*(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i;
const fullAddress = (a) => (/^https?:\/\//i.test(a.trim()) ? a.trim() : `http://${a.trim()}`);
/** Online, the server cannot reach the person's computer, but their own browser can. */
const onlyHere = (a) => !!a && LOCAL.test(a) && !LOCAL.test(window.location.host);

/** A website shown inside the app. You see pictures of a private browser; your clicks and typing are passed to it. */
export default function BrowserView({ home, space = 'site', bare = false }) {
  const [info, setInfo] = useState({ open: false, url: '', size: 'desktop', width: 1280, height: 800 });
  const [frame, setFrame] = useState(null);
  const [address, setAddress] = useState('');
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const screen = useRef(null);
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    const source = new EventSource(`/api/browser/stream?space=${space}`);
    source.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.type === 'frame') setFrame(data.data);
      else {
        setInfo(data);
        if (!data.open) setFrame(null);
      }
    };
    return () => source.close();
  }, [space]);
  // The local address the person opened; the server's browser knows nothing about it.
  const [pinned, setPinned] = useState('');
  useEffect(() => { if (!editing) setAddress(pinned || (info.url && !info.url.startsWith('chrome-error') ? info.url : home) || ''); }, [pinned, info.url, home, editing]);

  // A local project is shown straight from this computer, in a frame of its own.
  const [localSize, setLocalSize] = useState('desktop');
  const [reloads, setReloads] = useState(0);
  const local = !bare && onlyHere(address) && !editing;
  const run = async (path, body) => {
    setError('');
    if (local && path === '/browser/size') { setLocalSize(body.size); return; }
    if (local && path === '/browser/navigate') { setReloads((n) => n + 1); return; }
    if (path === '/browser/open') {
      const here = onlyHere(body.url);
      setPinned(here ? body.url : '');
      if (here) { setReloads((n) => n + 1); return; }
    }
    setBusy(true);
    try {
      await api(path, { ...body, space });
    } catch (e) {
      setError(e.message.split('\n')[0]);
    } finally {
      setBusy(false);
    }
  };
  // One at a time, so typed letters arrive in order.
  const input = useCallback((body) => {
    queue.current = queue.current.then(() => api('/browser/input', { ...body, space })).catch((e) => setError(e.message));
  }, [space]);

  const point = (event) => {
    const box = screen.current.querySelector('img').getBoundingClientRect();
    return { x: Math.round(((event.clientX - box.left) / box.width) * info.width), y: Math.round(((event.clientY - box.top) / box.height) * info.height) };
  };

  useEffect(() => {
    const element = screen.current;
    let dy = 0;
    let at = { x: 1, y: 1 };
    let timer = null;
    const wheel = (event) => {
      if (!element.querySelector('img')) return;
      event.preventDefault();
      dy += event.deltaY;
      at = point(event);
      timer ??= setTimeout(() => { input({ type: 'scroll', ...at, dy }); dy = 0; timer = null; }, 60);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  });

  const keyDown = (event) => {
    const combo = event.ctrlKey || event.metaKey;
    if (combo && event.key.toLowerCase() === 'v') return; // handled by paste
    if (event.key.length === 1 && !combo) input({ type: 'text', text: event.key });
    else if (SPECIAL.includes(event.key)) input({ type: 'key', key: `${event.shiftKey ? 'Shift+' : ''}${event.key}` });
    else if (combo && event.key.toLowerCase() === 'a') input({ type: 'key', key: 'Control+a' });
    else return;
    event.preventDefault();
  };

  return (
    <div className="browser">
      {!bare && <form className="browser__bar" onSubmit={(e) => { e.preventDefault(); setEditing(false); run('/browser/open', { url: address }); }}>
        <button type="button" className="icon-button" aria-label="Back" onClick={() => run('/browser/navigate', { action: 'back' })} disabled={!info.open}><ArrowLeft size={16} /></button>
        <button type="button" className="icon-button" aria-label="Forward" onClick={() => run('/browser/navigate', { action: 'forward' })} disabled={!info.open}><ArrowRight size={16} /></button>
        <button type="button" className="icon-button" aria-label="Reload" onClick={() => run('/browser/navigate', { action: 'reload' })} disabled={!info.open}><RotateCw size={15} /></button>
        <input className="browser__address" aria-label="Website address" value={address} placeholder="Type a website address" onFocus={() => setEditing(true)} onBlur={() => setEditing(false)} onChange={(e) => setAddress(e.target.value)} />
        <button type="submit" className="button button--secondary" disabled={!address || busy}>{busy ? 'Opening…' : 'Go'}</button>
        <span className="browser__sizes">
          {SIZES.map(([name, Icon]) => (
            <button key={name} type="button" className={`icon-button${info.size === name ? ' icon-button--active' : ''}`} aria-label={`${name} screen`} title={`${name} screen`} onClick={() => run('/browser/size', { size: name })}><Icon size={16} /></button>
          ))}
        </span>
      </form>}
      {error && <div className="notice notice--danger">{error}</div>}
      {onlyHere(address) && <div className="notice notice--info"><div>Shown from your computer. Keep your project running, and choose Allow if Chrome asks. Empty? <a href={fullAddress(address)} target="_blank" rel="noreferrer">Open it in a new tab</a>. The AI cannot see this page.</div></div>}
      {local && <iframe key={reloads} className={`browser__local browser__local--${localSize}`} title="Your local website" src={fullAddress(address)} allow="local-network-access; local-network; loopback-network" />}
      <div hidden={local} ref={screen} className={`browser__screen browser__screen--${info.size}`} tabIndex={0} role="application" aria-label="Website screen" onKeyDown={keyDown} onPaste={(e) => { e.preventDefault(); input({ type: 'text', text: e.clipboardData.getData('text') }); }}>
        {frame ? (
          <img src={`data:image/jpeg;base64,${frame}`} alt="The website" draggable="false" onClick={(e) => { screen.current.focus({ preventScroll: true }); input({ type: 'click', ...point(e) }); }} />
        ) : (
          <div className="browser__empty">
            <p>The website appears here, inside the app.</p>
            {home && <button type="button" className="button button--primary" disabled={busy} onClick={() => run('/browser/open', { url: home })}>Open {home}</button>}
          </div>
        )}
      </div>
    </div>
  );
}
