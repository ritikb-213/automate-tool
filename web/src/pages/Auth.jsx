import { useState } from 'react';
import { Wrench } from 'lucide-react';
import { api } from '../api.js';

export default function Auth({ onDone }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const path = mode === 'login' ? '/auth/login' : '/auth/register';
      const res = await fetch(`/api${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-taskfixer': '1' },
        body: JSON.stringify({ username, password, inviteCode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
      onDone(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div className="card" style={{ width: 'min(400px, 100%)', marginBottom: 0 }}>
        <div className="card__head">
          <span className="layout__brand" style={{ padding: 0, display: 'inline-flex' }}><Wrench size={18} /> TaskFixer</span>
          <span className="muted" style={{ fontSize: 13 }}>{mode === 'login' ? 'Sign in' : 'Create account'}</span>
        </div>
        <form onSubmit={submit}>
          <div className="field">
            <label className="field__label" htmlFor="auth-user">Username</label>
            <input id="auth-user" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="auth-pass">Password</label>
            <input id="auth-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required />
          </div>
          {mode === 'register' && (
            <div className="field">
              <label className="field__label" htmlFor="auth-invite">Invite code</label>
              <input id="auth-invite" value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} autoComplete="off" />
            </div>
          )}
          {error && <div className="notice notice--danger">{error}</div>}
          <div className="row row--spaced" style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
            <button className="button button--primary" type="submit" disabled={busy}>
              {busy ? 'Please wait...' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
            <button type="button" className="link-button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
              {mode === 'login' ? 'Create an account' : 'Already have an account?'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
