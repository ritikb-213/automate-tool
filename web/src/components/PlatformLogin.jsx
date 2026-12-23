import { useEffect, useState } from 'react';
import { ExternalLink, UserRoundPlus } from 'lucide-react';
import { api } from '../api.js';
import { Action, CONNECTION, Field, Notice } from './ui.jsx';
import BrowserView from './BrowserView.jsx';

/** Login, Use Another Account and Log out for one platform. Its own login page opens in a separate window. */
export default function PlatformLogin({ platform, reload, hosted: hostedProp = false, checkUrl = '' }) {
  const { key, name, url, connected, signingIn, error, status, viaToken } = platform;
  // The server says whether it is hosted, so every screen shows the live browser instead of a window that cannot open.
  const hosted = hostedProp || !!platform.hosted;
  const [typed, setTyped] = useState(null);
  const address = typed ?? url;
  // A one-time code for connect.bat, which signs in on your own computer.
  const [code, setCode] = useState('');
  useEffect(() => {
    if (connected) setCode('');
    if (!code) return undefined;
    const timer = setInterval(reload, 4000);
    return () => clearInterval(timer);
  }, [code, connected, reload]);
  useEffect(() => {
    if (!signingIn) return undefined;
    const timer = setInterval(reload, 1000);
    return () => clearInterval(timer);
  }, [signingIn, reload]);
  const google = hosted && !connected && !signingIn && !viaToken;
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
        {google && <Action disabled={!address.trim()} onClick={async () => {
          const res = await api(`/platforms/${key}/pair`, { url: address });
          setCode(res.code);
          await navigator.clipboard?.writeText(res.code).catch(() => {});
        }}>Sign in with Google</Action>}
        {!connected && <Action variant={google ? 'secondary' : 'primary'} icon={ExternalLink} disabled={signingIn || !address.trim()} onClick={() => run('signin', { url: address })}>Log in to {name}</Action>}
        <Action variant="secondary" icon={UserRoundPlus} disabled={signingIn || !address.trim()} confirm={`Use another ${name} account? TaskFixer's saved ${name} sign-in is removed and the login page opens again.`} onClick={() => run('another', { approved: true, url: address })}>Use Another Account</Action>
        {connected && <Action variant="secondary" disabled={signingIn} confirm={`Log TaskFixer out of ${name}?`} onClick={() => run('disconnect', { approved: true })}>Log out of {name}</Action>}
      </div>
      {!signingIn && (connected || status === 'expired' || status === 'failed') && <Action variant="secondary" onClick={() => run('check', { url: checkUrl || address })}>Check connection</Action>}
      {google && code && (
        <Notice>
          <div>
            <strong>Code copied.</strong> Now double-click <strong>connect.bat</strong> in your TaskFixer folder, press Enter, and sign in to {name}. Close that window when your tasks show.
            <br />If it asks for the code (valid 10 minutes): <code style={{ userSelect: 'all' }}>{code}</code>
          </div>
        </Notice>
      )}
      {status === 'authenticating' && (
        <>
          <Notice>
            {hosted
              ? `Sign in to ${name} on the screen below (click and type on it like a normal page), then press the button.`
              : `A normal browser window opened. Sign in to ${name} there, then close that window.`}
            <div className="row row--spaced"><Action onClick={() => run('check', { url: checkUrl || address })}>I’ve signed in, check now</Action></div>
          </Notice>
          {hosted && <BrowserView space={key} home={address} />}
        </>
      )}
      {(status === 'connecting' || status === 'reconnecting') && <Notice>{status === 'reconnecting' ? 'Opening the login page again…' : `Checking the ${name} connection…`}</Notice>}
      {status === 'expired' && !error && <Notice tone="warn">Your {name} sign-in has expired. Log in again.</Notice>}
      {error && !signingIn && !code && <Notice tone="danger">{error}</Notice>}
    </>
  );
}
