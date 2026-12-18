import { useState } from 'react';
import { CheckCircle2, Circle } from 'lucide-react';
import { api } from '../api.js';
import { Action, Card, CONNECTION, Field, Notice } from '../components/ui.jsx';
import PlatformLogin from '../components/PlatformLogin.jsx';

const Step = ({ done, number, title, status, children }) => (
  <Card title={`${number}. ${title}`} actions={<span className={`badge${done ? ' badge--done' : ''}`}>{done ? <CheckCircle2 size={14} /> : <Circle size={14} />} {status ? CONNECTION[status] : done ? 'Connected' : 'Not connected'}</span>}>{children}</Card>
);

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
      <p className="muted">Separate sign-ins. Each is saved with your account, works for every project, and is asked again only if it expires or you log out.</p>

      <Step done={claude.connected} number={1} title="Claude">
        {state.hosted ? (
          claude.signedIn
            ? <p>Claude is connected through this server. Nothing to sign in to.</p>
            : <Notice tone="warn">Claude is not set up on this server yet: the ANTHROPIC_API_KEY setting is missing.</Notice>
        ) : <>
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
