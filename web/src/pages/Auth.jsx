import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, MailCheck, ShieldCheck, Undo2, Zap } from 'lucide-react';
import Logo from '../components/Logo.jsx';
import { api } from '../api.js';

const GoogleLogo = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
    <path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-2.9-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z" />
    <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
  </svg>
);

/** 0 to 4, from length and variety. The server applies the real rules; this only guides the person. */
export function strengthOf(pw) {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw) && /[^\dA-Za-z]/.test(pw)) score += 1;
  return pw.length < 8 ? Math.min(score, 1) : score;
}
const STRENGTH = ['Too short', 'Weak', 'Okay', 'Good', 'Strong'];

function PasswordInput({ id, label, value, onChange, autoComplete, meter = false, hint }) {
  const [shown, setShown] = useState(false);
  const score = strengthOf(value);
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>{label}</label>
      <div className="auth__password">
        <input id={id} type={shown ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} required />
        <button type="button" className="icon-button auth__eye" onClick={() => setShown((s) => !s)} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown}>
          {shown ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
      {meter && value && (
        <div className="meter" aria-live="polite">
          <div className="meter__bars" aria-hidden="true">{[1, 2, 3, 4].map((n) => <span key={n} className={`meter__bar${score >= n ? ` meter__bar--${score}` : ''}`} />)}</div>
          <span className="meter__label">{STRENGTH[score]}</span>
        </div>
      )}
      {hint && <span className="field__hint">{hint}</span>}
    </div>
  );
}

const hashPart = () => {
  const [route, query = ''] = window.location.hash.replace(/^#\/?/, '').split('?');
  return { route, params: new URLSearchParams(query) };
};

/** Sign in, create an account, Google, forgot and reset password, and email confirmation. */
export default function Auth({ onDone, config = {} }) {
  const initial = hashPart();
  const [mode, setMode] = useState(initial.route === 'reset' ? 'reset' : initial.route === 'verify' ? 'verify' : 'login');
  const [token] = useState(initial.params.get('token') || '');
  const [identifier, setIdentifier] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState('');
  const [message, setMessage] = useState(() => {
    if (initial.route.startsWith('auth-error')) return { tone: 'danger', text: decodeURIComponent(initial.route.split('/').slice(1).join('/')) };
    return null;
  });
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  // A new recovery code is shown once, before moving on.
  const [newCode, setNewCode] = useState(null);

  useEffect(() => { document.documentElement.dataset.theme = 'light'; }, []);
  useEffect(() => { if (initial.route) window.history.replaceState(null, '', window.location.pathname); }, []); // the link's token is used once, then removed from the address bar

  const verifyToken = async () => {
    setBusy(true);
    try {
      const res = await api('/auth/verify', { token });
      onDone(res.user);
    } catch (err) {
      setMessage({ tone: 'danger', text: err.message });
      setMode('login');
    } finally { setBusy(false); }
  };
  useEffect(() => { if (mode === 'verify' && token) verifyToken(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (next) => { setMode(next); setMessage(null); setPassword(''); };
  const run = (fn) => async (e) => {
    e.preventDefault();
    setMessage(null);
    setBusy(true);
    try { await fn(); } catch (err) { setMessage({ tone: 'danger', text: err.message, code: err.code }); } finally { setBusy(false); }
  };

  const submitLogin = run(async () => { const res = await api('/auth/login', { identifier, password }); onDone(res.user); });
  const submitRegister = run(async () => {
    const res = await api('/auth/register', { email: identifier, name, password, inviteCode: invite });
    if (res.needsVerification) { setSentTo(identifier); setMode('sent'); }
    else if (res.recoveryCode) { setNewCode({ code: res.recoveryCode, user: res.user }); setMode('code'); }
    else onDone(res.user);
  });
  const submitForgot = run(async () => { await api('/auth/forgot', { email: identifier }); setSentTo(identifier); setMode('forgot-sent'); });
  const submitRecover = run(async () => {
    const res = await api('/auth/recover', { email: identifier, code, password });
    setCode(''); setPassword('');
    if (res.recoveryCode) { setNewCode({ code: res.recoveryCode, user: null }); setMode('code'); }
    else { setMode('login'); setMessage({ tone: 'success', text: 'The password was changed. Sign in with the new one, then change it under Account.' }); }
  });
  const submitSendCode = run(async () => { await api('/auth/code', { email: identifier }); setCode(''); setPassword(''); setMode('email-code'); });
  const submitEmailCode = run(async () => {
    await api('/auth/code/reset', { email: identifier, code, password });
    go('login');
    setMessage({ tone: 'success', text: 'Your password was changed. Sign in with the new one.' });
  });
  const afterCode = () => {
    if (newCode.user) return onDone(newCode.user);
    go('login');
    return setMessage({ tone: 'success', text: 'Your password was changed. Sign in with the new one.' });
  };
  const submitReset = run(async () => { await api('/auth/reset', { token, password }); setMode('login'); setPassword(''); setMessage({ tone: 'success', text: 'Your password was changed. Sign in with the new one.' }); });
  const resend = async () => {
    setBusy(true);
    try { await api('/auth/resend', { email: sentTo || identifier }); setMessage({ tone: 'success', text: 'A new confirmation email is on its way.' }); } catch (err) { setMessage({ tone: 'danger', text: err.message }); } finally { setBusy(false); }
  };

  const googleHref = useMemo(() => `/api/auth/google/start${invite.trim() ? `?invite=${encodeURIComponent(invite.trim())}` : ''}`, [invite]);
  const googleBlock = config.googleEnabled && (mode === 'login' || mode === 'register') && (
    <>
      <a className="button button--google" href={googleHref}><GoogleLogo /> Continue with Google</a>
      <div className="auth__divider"><span>or use email</span></div>
    </>
  );
  const banner = message && (
    <div className={`notice notice--${message.tone}`} role={message.tone === 'danger' ? 'alert' : 'status'}>
      {message.tone === 'danger' ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
      <span>{message.text}{message.code === 'unverified' && config.mailEnabled && <> <button type="button" className="link-button" onClick={resend}>Send a new link</button></>}</span>
    </div>
  );
  const submitLabel = (text) => (busy ? <><Loader2 size={16} className="spin" /> Please wait…</> : text);

  let body;
  if (mode === 'verify') {
    body = <div className="auth__center"><Loader2 size={28} className="spin" /><p>Confirming your email…</p>{banner}</div>;
  } else if (mode === 'sent' || mode === 'forgot-sent') {
    body = (
      <div className="auth__center">
        <MailCheck size={40} className="auth__icon" />
        <h2>Check your email</h2>
        <p className="muted">{mode === 'sent' ? 'We sent a confirmation link to' : 'If an account exists for'} <strong>{sentTo}</strong>{mode === 'sent' ? '. Open it to finish creating your account.' : ', a link to choose a new password is on its way. It works for one hour.'}</p>
        {banner}
        <div className="row auth__center-actions">
          {mode === 'sent' && <button type="button" className="button button--secondary" onClick={resend} disabled={busy}>Send it again</button>}
          <button type="button" className="link-button" onClick={() => go('login')}>Back to sign in</button>
        </div>
      </div>
    );
  } else if (mode === 'code') {
    body = (
      <div>
        <h2 className="auth__title">Save your recovery code</h2>
        <p className="muted">If you forget your password, this code is how you get back in. It is shown only now, and works once.</p>
        <p style={{ fontFamily: 'monospace', fontSize: 20, textAlign: 'center', userSelect: 'all' }}>{newCode.code}</p>
        <button type="button" className="button button--secondary auth__submit" onClick={() => navigator.clipboard?.writeText(newCode.code)}>Copy code</button>
        <button type="button" className="button button--primary auth__submit" onClick={afterCode}>I have saved it</button>
      </div>
    );
  } else if (mode === 'forgot' && config.emailCode) {
    body = (
      <form onSubmit={submitSendCode}>
        <h2 className="auth__title">Forgot your password?</h2>
        <p className="muted">Enter your email and we will send you a 6-digit code.</p>
        {banner}
        <div className="field"><label className="field__label" htmlFor="a-email">Email</label><input id="a-email" type="email" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="email" required /></div>
        <button className="button button--primary auth__submit" type="submit" disabled={busy}>{submitLabel('Send code')}</button>
        <button type="button" className="link-button auth__back" onClick={() => go('recover')}>Use a recovery code instead</button>
        <button type="button" className="link-button auth__back" onClick={() => go('login')}><Undo2 size={14} /> Back to sign in</button>
      </form>
    );
  } else if (mode === 'email-code') {
    body = (
      <form onSubmit={submitEmailCode}>
        <h2 className="auth__title">Check your email</h2>
        <p className="muted">If an account exists for <strong>{identifier}</strong>, a 6-digit code is on its way. It works for 10 minutes. Check spam too.</p>
        {banner}
        <div className="field"><label className="field__label" htmlFor="a-mailcode">6-digit code</label><input id="a-mailcode" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} required /></div>
        <PasswordInput id="a-newpw" label="New password" value={password} onChange={setPassword} autoComplete="new-password" meter hint="At least 8 characters, mixing letters with numbers or symbols." />
        <button className="button button--primary auth__submit" type="submit" disabled={busy}>{submitLabel('Change password')}</button>
        <button type="button" className="link-button auth__back" onClick={() => go('forgot')}>Send a new code</button>
        <button type="button" className="link-button auth__back" onClick={() => go('login')}><Undo2 size={14} /> Back to sign in</button>
      </form>
    );
  } else if (mode === 'recover' || (mode === 'forgot' && !config.mailEnabled)) {
    body = (
      <form onSubmit={submitRecover}>
        <h2 className="auth__title">Forgot your password?</h2>
        <p className="muted">{config.ownerReset && !config.emailCode ? 'Enter your email, a code and a new password. No recovery code? Ask the person who runs this workspace to reset it for you.' : 'Enter your email, your recovery code and a new password.'}</p>
        {banner}
        <div className="field"><label className="field__label" htmlFor="a-email">Email</label><input id="a-email" type="email" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="email" required /></div>
        <PasswordInput id="a-code" label={config.ownerReset && !config.emailCode ? 'Recovery code or owner code' : 'Recovery code'} value={code} onChange={setCode} autoComplete="off" />
        <PasswordInput id="a-newpw" label="New password" value={password} onChange={setPassword} autoComplete="new-password" meter hint="At least 8 characters, mixing letters with numbers or symbols." />
        <button className="button button--primary auth__submit" type="submit" disabled={busy}>{submitLabel('Change password')}</button>
        {config.googleEnabled && <a className="button button--google" href={googleHref}><GoogleLogo /> Continue with Google</a>}
        <button type="button" className="link-button auth__back" onClick={() => go('login')}><Undo2 size={14} /> Back to sign in</button>
      </form>
    );
  } else if (mode === 'forgot') {
    body = (
      <form onSubmit={submitForgot} noValidate={false}>
        <h2 className="auth__title">Forgot your password?</h2>
        <p className="muted">Enter your email and we will send you a link to choose a new one.</p>
        {banner}
        <div className="field"><label className="field__label" htmlFor="a-email">Email</label><input id="a-email" type="email" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="email" required /></div>
        <button className="button button--primary auth__submit" type="submit" disabled={busy}>{submitLabel('Send reset link')}</button>
        <button type="button" className="link-button auth__back" onClick={() => go('recover')}>Use a recovery code instead</button>
        <button type="button" className="link-button auth__back" onClick={() => go('login')}><Undo2 size={14} /> Back to sign in</button>
      </form>
    );
  } else if (mode === 'reset') {
    body = (
      <form onSubmit={submitReset}>
        <h2 className="auth__title">Choose a new password</h2>
        {!token && <div className="notice notice--danger" role="alert"><AlertCircle size={16} /><span>This reset link is incomplete. Ask for a new one.</span></div>}
        {banner}
        <PasswordInput id="a-newpw" label="New password" value={password} onChange={setPassword} autoComplete="new-password" meter hint="At least 8 characters, mixing letters with numbers or symbols." />
        <button className="button button--primary auth__submit" type="submit" disabled={busy || !token}>{submitLabel('Change password')}</button>
        <button type="button" className="link-button auth__back" onClick={() => go('forgot')}>Ask for a new link</button>
      </form>
    );
  } else if (mode === 'register') {
    body = (
      <form onSubmit={submitRegister}>
        <h2 className="auth__title">Create your account</h2>
        <p className="muted">Start fixing tickets in a few minutes.</p>
        {banner}
        {googleBlock}
        <div className="field"><label className="field__label" htmlFor="a-name">Name <span className="muted">(optional)</span></label><input id="a-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} /></div>
        <div className="field"><label className="field__label" htmlFor="a-email">Email</label><input id="a-email" type="email" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="email" required /></div>
        <PasswordInput id="a-pw" label="Password" value={password} onChange={setPassword} autoComplete="new-password" meter hint="At least 8 characters, mixing letters with numbers or symbols." />
        {config.inviteRequired && <div className="field"><label className="field__label" htmlFor="a-invite">Invite code</label><input id="a-invite" value={invite} onChange={(e) => setInvite(e.target.value)} autoComplete="off" required /><span className="field__hint">Ask the person who runs this workspace.</span></div>}
        <button className="button button--primary auth__submit" type="submit" disabled={busy}>{submitLabel('Create account')}</button>
        <p className="auth__switch">Already have an account? <button type="button" className="link-button" onClick={() => go('login')}>Sign in</button></p>
      </form>
    );
  } else {
    body = (
      <form onSubmit={submitLogin}>
        <h2 className="auth__title">Welcome back</h2>
        <p className="muted">Sign in to your workspace.</p>
        {banner}
        {googleBlock}
        <div className="field"><label className="field__label" htmlFor="a-id">Email</label><input id="a-id" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" required /></div>
        <PasswordInput id="a-pw" label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
        <div className="auth__row"><button type="button" className="link-button" onClick={() => go('forgot')}>Forgot password?</button></div>
        <button className="button button--primary auth__submit" type="submit" disabled={busy}>{submitLabel('Sign in')}</button>
        <p className="auth__switch">New here? <button type="button" className="link-button" onClick={() => go('register')}>Create an account</button></p>
      </form>
    );
  }

  return (
    <div className="auth">
      <aside className="auth__brand">
        <span className="auth__logo"><Logo size={38} className="logo--light" /></span>
        <h1>Turn client feedback into fixes.</h1>
        <p>Bring a ticket, pick a project, and review every change before it is made.</p>
        <ul>
          <li><ShieldCheck size={18} /><span><strong>You approve every change</strong>Nothing is edited, pushed or published without your say-so.</span></li>
          <li><Zap size={18} /><span><strong>From ticket to verified fix</strong>Analysis, edits and checks in one workflow.</span></li>
          <li><Undo2 size={18} /><span><strong>Safe by design</strong>Originals are kept, so any change can be undone.</span></li>
        </ul>
      </aside>
      <main className="auth__panel"><div className="auth__card">{config?.storageWarning && <div className="notice notice--warn" role="alert" style={{ marginBottom: 14 }}>{config.storageWarning}</div>}{body}</div></main>
    </div>
  );
}
