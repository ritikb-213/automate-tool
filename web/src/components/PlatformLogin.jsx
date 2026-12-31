import { useEffect, useState } from 'react';
import { ExternalLink, UserRoundPlus } from 'lucide-react';
import { api } from '../api.js';
import { Action, CONNECTION, Field, Notice } from './ui.jsx';

/** The sign-in tab. Opened straight from the click, so the browser does not block it as a pop-up. */
const openSignInTab = (key, oauth) => window.open(oauth ? `/api/platforms/${key}/oauth/start` : `#/signin/${key}`, `taskfixer-signin-${key}`);

/** Login, Use Another Account and Log out for one platform. Its own login page opens in a new tab. */
export default function PlatformLogin({ platform, reload, hosted: hostedProp = false, checkUrl = '' }) {
  const { key, name, url, connected, signingIn, error, status, viaToken } = platform;
  // The server says whether it is hosted, so every screen shows the live browser instead of a window that cannot open.
  const hosted = hostedProp || !!platform.hosted;
  const [typed, setTyped] = useState(null);
  const address = typed ?? url;
  useEffect(() => {
    if (!signingIn) return undefined;
    const timer = setInterval(reload, 1000);
    return () => clearInterval(timer);
  }, [signingIn, reload]);
  const { oauth } = platform;
  // Asana (when set up) signs in on Asana's own site; TaskFixer watches for the answer.
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting) return undefined;
    if (connected) { setWaiting(false); return undefined; }
    const timer = setInterval(reload, 2000);
    return () => clearInterval(timer);
  }, [waiting, connected, reload]);
  const run = async (action, body = {}) => {
    await api(`/platforms/${key}/${action}`, body);
    setTyped(null);
    await reload();
  };
  return (
    <>
      <Field label={`${name} address`}>
        <input value={address} onChange={(e) => setTyped(e.target.value)} placeholder={`Paste the address of ${name}`} />
      </Field>
      <p><span className={`badge badge--${status}`} role="status">{CONNECTION[status]}</span></p>
      <div className="row">
        {!connected && oauth && <Action icon={ExternalLink} onClick={() => { openSignInTab(key, true); setWaiting(true); }}>Connect {name}</Action>}
        {!connected && !oauth && <Action icon={ExternalLink} disabled={signingIn || !address.trim()} onClick={() => { if (hosted) openSignInTab(key); return run('signin', { url: address }); }}>Log in to {name}</Action>}
        <Action variant="secondary" icon={UserRoundPlus} disabled={signingIn || !address.trim()} confirm={`Use another ${name} account? TaskFixer's saved ${name} sign-in is removed and the login page opens again.`} onClick={async () => {
          if (oauth) { openSignInTab(key, true); setWaiting(true); await run('disconnect', { approved: true }); return; }
          if (hosted) openSignInTab(key);
          await run('another', { approved: true, url: address });
        }}>Use Another Account</Action>
        {connected && <Action variant="secondary" disabled={signingIn} confirm={`Log TaskFixer out of ${name}?`} onClick={() => run('disconnect', { approved: true })}>Log out of {name}</Action>}
      </div>
      {!signingIn && (connected || status === 'expired' || status === 'failed') && <Action variant="secondary" onClick={() => run('check', { url: checkUrl || address })}>Check connection</Action>}
      {status === 'authenticating' && (
        <Notice>
          {hosted
            ? <>The {name} login page is in a new tab. Sign in there. <a href={`#/signin/${key}`} target={`taskfixer-signin-${key}`}>Open the tab again</a></>
            : `A normal browser window opened. Sign in to ${name} there, then close that window.`}
          <div className="row row--spaced"><Action onClick={() => run('check', { url: checkUrl || address })}>I’ve signed in, check now</Action></div>
        </Notice>
      )}
      {(status === 'connecting' || status === 'reconnecting') && <Notice>{status === 'reconnecting' ? 'Opening the login page again…' : `Checking the ${name} connection…`}</Notice>}
      {status === 'expired' && !error && <Notice tone="warn">Your {name} sign-in has expired. Log in again.</Notice>}
      {error && !signingIn && <Notice tone="danger">{error}</Notice>}
    </>
  );
}
