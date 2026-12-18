import { useEffect, useState } from 'react';
import { LogIn, Unplug } from 'lucide-react';
import { api } from '../api.js';
import { Action } from './ui.jsx';

export default function ClaudeButton({ claude, reload }) {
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
  // On the website the server's own key is used: nothing to connect, only a warning if the key is missing.
  if (claude.provider === 'Anthropic API' && claude.method?.includes('server')) {
    return claude.signedIn ? null : <span className="muted">Claude is not set up on this server yet (ANTHROPIC_API_KEY is missing).</span>;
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
      {waiting && <span className="muted">Finish signing in on Claude’s page (choose “Continue with Google”)…</span>}
      {!waiting && <span className="muted">Sign in on Claude’s own page; Google works there.</span>}
      <Action icon={LogIn} onClick={connect}>Connect Claude</Action>
    </span>
  );
}
