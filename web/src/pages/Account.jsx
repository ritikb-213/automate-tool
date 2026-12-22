import { useState } from 'react';
import { BadgeCheck, LogOut, MonitorSmartphone, ShieldAlert, Trash2 } from 'lucide-react';
import { api, useApi } from '../api.js';
import { Action, Card, Field, Notice } from '../components/ui.jsx';
import { strengthOf } from './Auth.jsx';
import { addPasskey, passkeysSupported } from '../passkeys.js';

const when = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const device = (agent = '') => {
  const browser = /Edg\//.test(agent) ? 'Edge' : /Chrome\//.test(agent) ? 'Chrome' : /Firefox\//.test(agent) ? 'Firefox' : /Safari\//.test(agent) ? 'Safari' : 'Browser';
  const os = /Windows/.test(agent) ? 'Windows' : /Android/.test(agent) ? 'Android' : /iPhone|iPad/.test(agent) ? 'iOS' : /Mac OS/.test(agent) ? 'macOS' : /Linux/.test(agent) ? 'Linux' : 'unknown system';
  return `${browser} on ${os}`;
};

/** The signed-in person's own profile, password and sign-ins. */
export default function Account({ onLogout, onProfile }) {
  const { data: me, reload, error } = useApi('/account');
  const [name, setName] = useState(null);
  const [pw, setPw] = useState({ current: '', next: '' });
  const [confirmPw, setConfirmPw] = useState('');
  const [deleteText, setDeleteText] = useState('');
  const [saved, setSaved] = useState('');
  const [codePw, setCodePw] = useState('');
  if (error) return <Notice tone="danger">Your account could not be loaded. {error}</Notice>;
  if (!me) return <div className="skeleton skeleton--card" aria-busy="true" aria-label="Loading your account" />;
  const shownName = name ?? me.name;
  const note = (text) => { setSaved(text); setTimeout(() => setSaved(''), 4000); };

  return (
    <>
      <h1 className="page-title">Account</h1>
      {saved && <div className="notice notice--success" role="status">{saved}</div>}

      <Card title="Profile">
        <div className="profile">
          <span className="profile__avatar" aria-hidden="true">{(me.name || me.email || me.username || '?').trim()[0].toUpperCase()}</span>
          <div>
            <strong>{me.name || 'No name yet'}</strong>
            <div className="muted">{me.email || me.username} {me.email && (me.emailVerified ? <span className="badge badge--done"><BadgeCheck size={13} /> Verified</span> : <span className="badge">Not confirmed</span>)}</div>
            <div className="muted">Member since {new Date(me.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}{me.google ? ' · Google sign-in linked' : ''}</div>
          </div>
        </div>
        <Field label="Display name"><input value={shownName} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
        <Action disabled={shownName === me.name} onClick={async () => { await api('/account/profile', { name: shownName }); await reload(); onProfile?.(); note('Your name was saved.'); }}>Save name</Action>
      </Card>

      <Card title={me.hasPassword ? 'Change password' : 'Set a password'}>
        {!me.hasPassword && <p className="muted">You sign in with Google. You can also add a password.</p>}
        {me.hasPassword && <Field label="Current password"><input type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" /></Field>}
        <Field label="New password" hint={pw.next ? `Strength: ${['Too short', 'Weak', 'Okay', 'Good', 'Strong'][strengthOf(pw.next)]}. Other devices will be signed out.` : 'At least 8 characters, mixing letters with numbers or symbols. Other devices will be signed out.'}>
          <input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" />
        </Field>
        <Action disabled={!pw.next || (me.hasPassword && !pw.current)} onClick={async () => { await api('/account/password', { current: pw.current, next: pw.next }); setPw({ current: '', next: '' }); await reload(); note('Your password was changed.'); }}>Update password</Action>
      </Card>

      <Card title="Passkey for password recovery">
        <p className="muted">{me.passkeys ? `You have ${me.passkeys} passkey${me.passkeys > 1 ? 's' : ''}. If you forget your password, use it on the sign-in page.` : 'Add a passkey (fingerprint, face or device PIN). Without one, a forgotten password cannot be reset.'}</p>
        {!passkeysSupported() && <Notice tone="warn">This browser does not support passkeys.</Notice>}
        {me.hasPassword && <Field label="Your password"><input type="password" value={codePw} onChange={(e) => setCodePw(e.target.value)} autoComplete="current-password" /></Field>}
        <div className="row">
          <Action disabled={!passkeysSupported() || (me.hasPassword && !codePw)} onClick={async () => { await addPasskey(codePw); setCodePw(''); await reload(); note('Passkey added.'); }}>Add a passkey</Action>
          {me.passkeys > 0 && <Action variant="secondary" disabled={me.hasPassword && !codePw} confirm="Remove all passkeys? You will not be able to reset a forgotten password until you add one again." onClick={async () => { await api('/account/passkey/remove', { password: codePw }); setCodePw(''); await reload(); note('Passkeys removed.'); }}>Remove passkeys</Action>}
        </div>
      </Card>

      <Card title="Where you are signed in" actions={me.sessions.length > 1 && (
        <Action variant="secondary" icon={LogOut} confirm="Sign out of every other device?" onClick={async () => { await api('/account/sessions/revoke-others', {}); await reload(); note('Other devices were signed out.'); }}>Sign out other devices</Action>
      )}>
        <ul className="sessions">
          {me.sessions.map((s) => (
            <li key={s.id} className="sessions__item">
              <MonitorSmartphone size={18} />
              <span><strong>{device(s.agent)}</strong>{s.current && <span className="badge badge--done">This device</span>}<br /><span className="muted">Signed in {when(s.created)} · last active {when(s.last)}</span></span>
            </li>
          ))}
        </ul>
        <Action variant="secondary" icon={LogOut} onClick={onLogout}>Sign out</Action>
      </Card>

      <Card title={<span className="danger-title"><ShieldAlert size={16} /> Delete account</span>}>
        <p className="muted">This permanently deletes your account, projects, tickets, reports and saved sign-ins from this server. It cannot be undone. Your own project repositories and tickets elsewhere are not touched.</p>
        {me.hasPassword && <Field label="Your password"><input type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} autoComplete="current-password" /></Field>}
        <Field label="Type DELETE to confirm"><input value={deleteText} onChange={(e) => setDeleteText(e.target.value)} autoComplete="off" /></Field>
        <Action variant="secondary" icon={Trash2} disabled={deleteText !== 'DELETE' || (me.hasPassword && !confirmPw)} confirm="Delete your account and everything saved with it?" onClick={async () => { await api('/account/delete', { password: confirmPw, confirm: deleteText }); window.location.hash = ''; window.location.reload(); }}>Delete my account</Action>
      </Card>
    </>
  );
}
