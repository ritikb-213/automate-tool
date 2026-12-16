import { useState } from 'react';
import { Wrench } from 'lucide-react';
import { api } from '../api.js';
import { Action, Field, Notice } from '../components/ui.jsx';
import GoogleSetup from '../components/GoogleSetup.jsx';

const GOOGLE = '/auth/google/start';

function AccountForm({ creating, reload }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const submit = async () => {
    await api(creating ? '/auth/signup' : '/auth/login', { email, password });
    await reload();
  };
  return (
    <form className="login__form" onSubmit={(e) => { e.preventDefault(); e.currentTarget.querySelector('.button--primary').click(); }}>
      <Field label="Email"><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password" hint={creating ? 'At least 8 characters. Choose a new one, not your Google password.' : undefined}>
        <input type="password" autoComplete={creating ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Action disabled={!email || !password} onClick={submit}>{creating ? 'Create account' : 'Sign in'}</Action>
      {/* Lets the Enter key submit the form. */}
      <button type="submit" hidden>Submit</button>
    </form>
  );
}

export default function Login({ auth, error, reload }) {
  const [help, setHelp] = useState(false);
  const creating = !auth.owner;
  const password = creating || auth.hasPassword;
  return (
    <main className="login">
      <div className="card login__box">
        <span className="login__icon"><Wrench size={24} /></span>
        <h1 className="login__title">{creating ? 'Create your account' : 'Sign in to TaskFixer'}</h1>
        {error && <Notice tone="danger">{error}</Notice>}
        {password && <AccountForm creating={creating} reload={reload} />}
        {password && (auth.configured || creating) && <p className="login__or">or</p>}
        {auth.configured && <a className="button button--secondary login__google" href={GOOGLE}>Continue with Google</a>}
        {!auth.configured && creating && (
          <>
            <button type="button" className="button button--secondary login__google" aria-expanded={help} onClick={() => setHelp((h) => !h)}>Continue with Google</button>
            {help && (
              <>
                <Notice>Google sign-in is not set up yet. Create an account above to start now.</Notice>
                <details className="fold login__setup"><summary>Set up Google sign-in</summary><GoogleSetup onSaved={() => window.location.assign(GOOGLE)} /></details>
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}
