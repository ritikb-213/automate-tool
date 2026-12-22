import { useState } from 'react';
import { CheckCircle2, Circle } from 'lucide-react';
import { api } from '../api.js';
import { Action, Card, CONNECTION, Field, Notice } from '../components/ui.jsx';
import PlatformLogin from '../components/PlatformLogin.jsx';

const Step = ({ done, number, title, status, children }) => (
  <Card title={`${number}. ${title}`} actions={<span className={`badge${done ? ' badge--done' : ''}`}>{done ? <CheckCircle2 size={14} /> : <Circle size={14} />} {status ? CONNECTION[status] : done ? 'Connected' : 'Not connected'}</span>}>{children}</Card>
);

/** Claude on the website: each person signs in with their own Claude account (or uses the server's key, if it has one). */
function HostedClaude({ claude, reload }) {
  const [link, setLink] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const guard = (fn) => async () => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const begin = guard(async () => {
    const result = await api('/claude/connect', {});
    setLink(result.url || '');
    await reload();
  });
  const finish = guard(async () => {
    const result = await api('/claude/code', { code });
    if (!result.signedIn) throw new Error('Claude did not accept that code. Press Sign in with Claude and try again.');
    setLink('');
    setCode('');
    await reload();
  });
  const mode = claude.mode || 'login';
  return (
    <>
      {claude.serverKey && (
        <div className="row">
          <Action variant={mode === 'login' ? 'primary' : 'secondary'} onClick={async () => { await api('/claude/mode', { mode: 'login' }); await reload(); }}>My Claude login</Action>
          <Action variant={mode === 'server' ? 'primary' : 'secondary'} onClick={async () => { await api('/claude/mode', { mode: 'server' }); await reload(); }}>Server’s shared key</Action>
        </div>
      )}
      {mode === 'server' && <p>Claude is used through this server’s shared key. Nothing to sign in to.</p>}
      {mode === 'login' && (claude.signedIn ? (
        <>
          <p>Signed in to Claude as <strong>{claude.email || claude.method}</strong>{claude.plan ? ` (${claude.plan})` : ''}. This sign-in is yours alone.</p>
          <Action variant="secondary" confirm="Sign this account out of Claude on this server?" onClick={async () => { await api('/claude/logout', { approved: true }); await reload(); }}>Sign out of Claude</Action>
        </>
      ) : (
        <>
          {!claude.installed && <Notice tone="warn">Claude Code is not installed on this server.</Notice>}
          <Action disabled={busy || !claude.installed} onClick={begin}>Sign in with Claude</Action>
          {link && (
            <Notice>
              <ol>
                <li><a href={link} target="_blank" rel="noreferrer">Open Claude’s sign-in page</a> and approve the sign-in.</li>
                <li>Claude shows you a code. Copy it and paste it here:</li>
              </ol>
              <div className="row">
                <input className="grow" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste the code" autoComplete="off" />
                <Action disabled={busy || !code.trim()} onClick={finish}>Finish sign-in</Action>
              </div>
            </Notice>
          )}
          {error && <Notice tone="danger">{error}</Notice>}
        </>
      ))}
    </>
  );
}

/** Claude and platform sign-ins, each on its own. None of them is ever filled in from another one. */
export default function SignIns({ state, reload }) {
  const [email, setEmail] = useState('');
  const [waiting, setWaiting] = useState(false);
  if (!state) return <p className="muted">Loading…</p>;
  const { claude, platforms } = state;

  const connectClaude = async () => {
    const result = await api('/claude/connect', { email });
    setWaiting(!!result.waiting);
    await reload();
  };
  const switchClaude = async () => {
    await api('/claude/logout', { approved: true });
    await connectClaude();
  };

  return (
    <>
      <h1 className="page-title">Sign-ins</h1>
      {state.hosted && state.platformsReady === false && (
        <Notice tone="warn"><strong>Required:</strong> sign in to {state.missingPlatforms.join(', ')} to continue. TaskFixer opens once all three platforms are signed in, whether or not Claude is connected. Your sign-in in your own Chrome cannot be used here, so sign in once below.</Notice>
      )}
      <p className="muted">Separate sign-ins. Each is saved with your account, works for every project, and is asked again only if it expires or you log out.</p>

      <Step done={claude.connected} number={1} title="Claude (optional)">
        <p className="muted">TaskFixer works without Claude: Google Gemini is the default AI engine{state.ai?.ready ? ` (${state.ai.active} is ready)` : ''}. Connect Claude only if you want it as an extra engine.</p>
        {state.hosted ? <HostedClaude claude={claude} reload={reload} /> : <>
        {!claude.installed && <Notice tone="warn">Claude Code is not installed. <a href="#/settings">See Settings</a> for the one-line install command.</Notice>}
        {claude.signedIn ? (
          <>
            <p>Claude account: <strong>{claude.email || claude.method}</strong></p>
            <div className="row">
              {!claude.connected && <Action onClick={connectClaude}>Use this account</Action>}
              {!state.hosted && <Action variant="secondary" confirm="Log TaskFixer out of this Claude account and sign in with another?" onClick={switchClaude}>Use a different account</Action>}
            </div>
          </>
        ) : (
          <>
            <Field label="Which Google account do you want to use for Claude? (optional)" hint="This only fills in the address on Claude’s sign-in page. You choose and confirm the account there.">
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@gmail.com" />
            </Field>
            <Action disabled={!claude.installed} onClick={connectClaude}>Connect Claude</Action>
          </>
        )}
        {waiting && !claude.signedIn && <Notice>Finish signing in on Claude’s page (“Continue with Google”). This screen updates by itself.</Notice>}
        <p className="muted">If Claude’s page opens already signed in to the wrong account, switch accounts on that page before you approve.</p>
        </>}
      </Step>

      {platforms.map((p, i) => (
        <Step key={p.key} done={p.connected} number={i + 2} title={p.name} status={p.status}>
          <PlatformLogin platform={p} reload={reload} hosted={!!state.hosted} />
        </Step>
      ))}
    </>
  );
}
