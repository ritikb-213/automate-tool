import { useEffect, useRef } from 'react';
import { api, useApi } from '../api.js';
import { Action, Notice } from '../components/ui.jsx';
import BrowserView from '../components/BrowserView.jsx';

/** A tab holding only one platform's login page. It closes itself once the sign-in is saved. */
export default function PlatformSignIn({ platformKey }) {
  const { data: state, error, reload } = useApi('/state', 1000);
  const platform = state?.platforms.find((p) => p.key === platformKey);
  const started = useRef(false);
  if (platform?.signingIn) started.current = true;
  const done = !!platform && platform.connected && !platform.signingIn;
  useEffect(() => {
    if (!done || !(started.current || platform.viaToken)) return undefined;
    const timer = setTimeout(() => window.close(), 1500);
    return () => clearTimeout(timer);
  }, [done, platform?.viaToken]);

  if (!platform) return <main className="signin-tab"><p className="muted">{error || 'Opening…'}</p></main>;
  const { key, name, url, signingIn, status } = platform;
  return (
    <main className="signin-tab">
      <header className="signin-tab__head">
        <h1>{name} login</h1>
        {status === 'authenticating' && <Action onClick={async () => { await api(`/platforms/${key}/check`, { url }); await reload(); }}>I’ve signed in, check now</Action>}
      </header>
      {done && <Notice><div><strong>{name} is connected.</strong> Close this tab and go back to TaskFixer.</div></Notice>}
      {!done && platform.error && !signingIn && <Notice tone="danger">{platform.error}</Notice>}
      {!done && signingIn && status === 'authenticating' && (
        <>
          <p className="muted">Sign in with your {name} email and password. Google sign-in does not work on this page.</p>
          <BrowserView space={key} home={url} bare />
        </>
      )}
      {!done && signingIn && status !== 'authenticating' && <p className="muted">Opening the {name} login page…</p>}
      {!done && !signingIn && !platform.oauth && url && <Action onClick={async () => { await api(`/platforms/${key}/signin`, { url }); await reload(); }}>Open the login page</Action>}
      {!done && platform.oauth && <a className="button button--primary" href={`/api/platforms/${key}/oauth/start`}>Connect {name}</a>}
    </main>
  );
}
