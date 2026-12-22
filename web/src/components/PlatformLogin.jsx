import { useEffect, useState } from 'react';
import { ExternalLink, UserRoundPlus } from 'lucide-react';
import { api } from '../api.js';
import { Action, CONNECTION, Field, Notice } from './ui.jsx';

/** Asana only: connect with a personal access token (Asana's official API) instead of a browser sign-in. */
function AsanaToken({ platform, reload }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const connect = async () => {
    setBusy(true); setError(''); setDone('');
    try { const r = await api('/platforms/asana/token', { token }); setDone(`Connected to Asana as ${r.name}.`); setToken(''); await reload(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Notice>
      <strong>Recommended for Asana: connect with an access token.</strong> It does not need a browser login (Google sign-in often refuses a server’s browser), and it keeps working until you remove it.
      <ol>
        <li>In Asana, open your profile photo → <strong>Settings</strong> → <strong>Apps</strong> → <strong>Manage developer apps</strong> → <strong>Create new token</strong>.</li>
        <li>Copy the token and paste it here. It is checked with Asana, stored only in your own account, and never shown again.</li>
      </ol>
      {platform.viaToken ? <p>Connected with an access token.</p> : null}
      <div className="row">
        <input className="grow" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={platform.viaToken ? 'Paste a new token to replace it' : 'Paste your Asana access token'} />
        <Action disabled={busy || token.trim().length < 10} onClick={connect}>Connect with token</Action>
        {platform.viaToken && <Action variant="secondary" confirm="Remove the saved Asana access token?" onClick={async () => { await api('/platforms/asana/token/remove', { approved: true }); await reload(); }}>Remove token</Action>}
      </div>
      {done && <p>{done}</p>}
      {error && <Notice tone="danger">{error}</Notice>}
    </Notice>
  );
}
import BrowserView from './BrowserView.jsx';

/** Login, Use Another Account and Log out for one platform. Its own login page opens in a separate window. */
export default function PlatformLogin({ platform, reload, hosted = false }) {
  const { key, name, url, connected, signingIn, error, status } = platform;
  const [typed, setTyped] = useState(null);
  const address = typed ?? url;
  useEffect(() => {
    if (!signingIn) return undefined;
    const timer = setInterval(reload, 1000);
    return () => clearInterval(timer);
  }, [signingIn, reload]);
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
      {key === 'asana' && hosted && <AsanaToken platform={platform} reload={reload} />}
      <p><span className={`badge badge--${status}`} role="status">{CONNECTION[status]}</span></p>
      <div className="row">
        {!connected && <Action icon={ExternalLink} disabled={signingIn || !address.trim()} onClick={() => run('signin', { url: address })}>Log in to {name}</Action>}
        <Action variant="secondary" icon={UserRoundPlus} disabled={signingIn || !address.trim()} confirm={`Use another ${name} account? TaskFixer's saved ${name} sign-in is removed and the login page opens again.`} onClick={() => run('another', { approved: true, url: address })}>Use Another Account</Action>
        {connected && <Action variant="secondary" disabled={signingIn} confirm={`Log TaskFixer out of ${name}?`} onClick={() => run('disconnect', { approved: true })}>Log out of {name}</Action>}
      </div>
      {!signingIn && (connected || status === 'expired' || status === 'failed') && <Action variant="secondary" onClick={() => run('check', { url: address })}>Check connection</Action>}
      {status === 'authenticating' && (
        <>
          <Notice>
            {hosted
              ? `Sign in to ${name} on the screen below (click and type on it like a normal page), then press the button.`
              : `A normal browser window opened. Sign in to ${name} there, then close that window.`}
            <div className="row row--spaced"><Action onClick={() => run('check', { url: address })}>I’ve signed in, check now</Action></div>
          </Notice>
          {hosted && <BrowserView space={key} home={address} />}
        </>
      )}
      {(status === 'connecting' || status === 'reconnecting') && <Notice>{status === 'reconnecting' ? 'Opening the login page again…' : `Checking the ${name} connection…`}</Notice>}
      {status === 'expired' && !error && <Notice tone="warn">Your {name} sign-in has expired. Log in again.</Notice>}
      {error && !signingIn && <Notice tone="danger">{error}</Notice>}
    </>
  );
}
