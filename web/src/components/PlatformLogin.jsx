import { useEffect, useState } from 'react';
import { ExternalLink, UserRoundPlus } from 'lucide-react';
import { api } from '../api.js';
import { Action, CONNECTION, Field, Notice } from './ui.jsx';
import useExtension from './useExtension.js';
import BrowserView from './BrowserView.jsx';

/** Login, Use Another Account and Log out for one platform. Its own login page opens in a separate window. */
export default function PlatformLogin({ platform, reload, hosted: hostedProp = false, checkUrl = '' }) {
  const { key, name, url, connected, signingIn, error, status, viaToken } = platform;
  // The server says whether it is hosted, so every screen shows the live browser instead of a window that cannot open.
  const hosted = hostedProp || !!platform.hosted;
  const [typed, setTyped] = useState(null);
  const address = typed ?? url;
  const { extension } = platform;
  const link = useExtension({ platformKey: key, address, reload, connected, expired: status === 'expired', enabled: !!extension });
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
      <p><span className={`badge badge--${status}`} role="status">{CONNECTION[status]}</span></p>
      <div className="row">
        {extension && !connected && <Action disabled={signingIn || link.waiting} onClick={link.connect}>{link.waiting ? 'Waiting…' : `Connect ${name}`}</Action>}
        {!connected && <Action variant={extension ? 'secondary' : 'primary'} icon={ExternalLink} disabled={signingIn || !address.trim()} onClick={() => run('signin', { url: address })}>{extension ? 'Use email and password instead' : `Log in to ${name}`}</Action>}
        <Action variant="secondary" icon={UserRoundPlus} disabled={signingIn || !address.trim()} confirm={`Use another ${name} account? TaskFixer's saved ${name} sign-in is removed and the login page opens again.`} onClick={() => run('another', { approved: true, url: address })}>Use Another Account</Action>
        {connected && <Action variant="secondary" disabled={signingIn} confirm={`Log TaskFixer out of ${name}?`} onClick={() => run('disconnect', { approved: true })}>Log out of {name}</Action>}
      </div>
      {!signingIn && (connected || status === 'expired' || status === 'failed') && <Action variant="secondary" onClick={() => run('check', { url: checkUrl || address })}>Check connection</Action>}
      {link.missing && !connected && (
        <Notice>
          <div>
            <strong>One-time setup (Chrome or Edge on a computer)</strong>
            <ol>
              <li><a href="/taskfixer-connect.zip">Download TaskFixer Connect</a> and unzip it.</li>
              <li>Open <code>chrome://extensions</code> (Edge: <code>edge://extensions</code>) and turn on <strong>Developer mode</strong>.</li>
              <li>Click <strong>Load unpacked</strong>, pick the unzipped folder, then reload this page.</li>
            </ol>
          </div>
        </Notice>
      )}
      {link.waiting && <Notice>Sign in to {name} in the tab that opened (Google is fine). This page connects by itself.</Notice>}
      {link.error && !connected && <Notice tone="danger">{link.error}</Notice>}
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
      {error && !signingIn && !link.waiting && !link.error && <Notice tone="danger">{error}</Notice>}
    </>
  );
}
