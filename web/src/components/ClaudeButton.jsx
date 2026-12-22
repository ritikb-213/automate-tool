import { useEffect, useState } from 'react';
import { LogIn, Unplug } from 'lucide-react';
import { api } from '../api.js';
import { Action } from './ui.jsx';

export default function ClaudeButton({ claude, reload, ai }) {
  const [waiting, setWaiting] = useState(false);

  const connect = async () => {
    const result = await api('/claude/connect', {});
    setWaiting(!!result.waiting);
    await reload();
  };
  // After you finish on Claude's page, the connection completes by itself (you already asked for it).
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(async () => {
      const state = await api('/state').catch(() => null);
      if (state?.claude.signedIn) {
        setWaiting(false);
        await api('/claude/connect', {});
        reload();
      }
    }, 3000);
    const stop = setTimeout(() => setWaiting(false), 5 * 60_000);
    return () => { clearInterval(timer); clearTimeout(stop); };
  }, [waiting, reload]);

  if (!claude) return null;
  // On the website Claude is signed in on the Sign-ins page, not from this button.
  if (claude.mode) {
    return claude.signedIn
      ? <span className="claude"><span className="claude__dot" /><span className="claude__who">Claude connected{claude.email ? ` · ${claude.email}` : ''}</span></span>
      : <span className="claude">{ai?.ready && <span className="claude__who">AI: {ai.active}</span>}<a className="button" href="#/signins">Add Claude (optional)</a></span>;
  }
  if (claude.connected) {
    return (
      <span className="claude">
        <span className="claude__dot" />
        <span className="claude__who">Claude connected{claude.email ? ` · ${claude.email}` : ''}</span>
        <Action variant="secondary" icon={Unplug} onClick={async () => { await api('/claude/disconnect', {}); await reload(); }}>Disconnect</Action>
      </span>
    );
  }
  return (
    <span className="claude">
      {ai?.ready && <span className="claude__who">AI: {ai.active}</span>}
      {waiting && <span className="muted">Finish signing in on Claude’s page (choose “Continue with Google”)…</span>}
      
      <Action variant="secondary" icon={LogIn} onClick={connect}>Connect Claude (optional)</Action>
    </span>
  );
}
