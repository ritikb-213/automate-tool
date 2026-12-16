import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from '../store.js';

/*
 * The login for TaskFixer itself: an account made here (email + a TaskFixer password) or Google. It has
 * nothing to do with the Claude or OPusriver sign-ins. TaskFixer never sees a Google password and keeps
 * no Google tokens. Its own passwords are stored only as salted scrypt hashes.
 */
export const SESSION_DAYS = 30;
const DAY = 24 * 60 * 60_000;
const GOOGLE = { authUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token' };

const random = () => crypto.randomBytes(32).toString('base64url');
const sha = (v) => crypto.createHash('sha256').update(v).digest('base64url');
const hashPassword = (password, salt) => crypto.scryptSync(password, salt, 64).toString('base64url');
export const maskEmail = (email) => email.replace(/^(.).*(@.*)$/, '$1•••$2');

export function createUserLogin({ dataDir, clientId = '', clientSecret = '', endpoints = GOOGLE }) {
  const file = path.join(dataDir, 'user-login.json');
  const pending = new Map();
  const read = () => ({ clientId: '', clientSecret: '', owner: null, sessions: [], ...(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}) });
  const save = (data) => writeFileAtomic(file, JSON.stringify(data, null, 2));
  const client = () => (clientId ? { clientId, clientSecret } : read());
  const live = (sessions) => sessions.filter((s) => s.expires > Date.now());
  let failures = 0;
  let lockedUntil = 0;

  const startSession = (data, owner) => {
    const token = random();
    save({ ...data, owner, sessions: [...live(data.sessions).slice(-9), { hash: sha(token), expires: Date.now() + SESSION_DAYS * DAY }] });
    return token;
  };

  return {
    status() {
      const { owner } = read();
      return { configured: !!client().clientId, owner: owner ? maskEmail(owner.email) : null, hasPassword: !!owner?.password };
    },

    /** Makes the one account of this installation. */
    createAccount(email, password) {
      const data = read();
      if (data.owner) throw new Error('An account already exists here. Sign in instead.');
      const address = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error('Enter your email address');
      if (String(password || '').length < 8) throw new Error('Use a password of at least 8 characters');
      const salt = random();
      return startSession(data, { email: address, name: '', password: { salt, hash: hashPassword(String(password), salt) } });
    },

    signIn(email, password) {
      if (Date.now() < lockedUntil) throw new Error('Too many wrong tries. Wait a minute and try again.');
      const data = read();
      const stored = data.owner?.password;
      const given = hashPassword(String(password || ''), stored?.salt || 'none');
      const ok = !!stored && data.owner.email === String(email || '').trim().toLowerCase()
        && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(stored.hash));
      if (!ok) {
        failures += 1;
        if (failures >= 5) { failures = 0; lockedUntil = Date.now() + 60_000; }
        throw new Error('Wrong email or password');
      }
      failures = 0;
      return startSession(data, data.owner);
    },

    /** Saves the Google client details: before there is an account, or by its signed-in owner. */
    setup(id, secret, signedIn = false) {
      const data = read();
      if (data.owner && !signedIn) throw new Error('Sign in first to change the Google setup');
      const next = String(id || '').trim();
      if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(next)) throw new Error('The client ID ends with .apps.googleusercontent.com');
      save({ ...data, clientId: next, clientSecret: String(secret || '').trim() });
    },

    start(redirectUri) {
      const { clientId: id } = client();
      if (!id) throw new Error('Google login is not set up yet');
      const state = random();
      const verifier = random();
      const nonce = random();
      for (const [key, value] of pending) if (value.expires < Date.now()) pending.delete(key);
      pending.set(state, { verifier, nonce, redirectUri, expires: Date.now() + 10 * 60_000 });
      const url = `${endpoints.authUrl}?${new URLSearchParams({
        client_id: id, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile',
        state, nonce, code_challenge: sha(verifier), code_challenge_method: 'S256', prompt: 'select_account',
      })}`;
      return { url, state };
    },

    /** Handles Google's answer and returns a new session token. */
    async finish({ state, code, error }, stateCookie) {
      const attempt = pending.get(state);
      pending.delete(state);
      if (!attempt || attempt.expires < Date.now() || stateCookie !== state) throw new Error('That sign-in attempt expired. Please try again.');
      if (error || !code) throw new Error('Google sign-in was cancelled');
      const { clientId: id, clientSecret: secret } = client();
      const res = await fetch(endpoints.tokenUrl, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code', code, client_id: id, ...(secret && { client_secret: secret }),
          redirect_uri: attempt.redirectUri, code_verifier: attempt.verifier,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.id_token) throw new Error(`Google refused the sign-in (${body.error_description || body.error || res.status}). Check the client ID and secret.`);
      // The token came straight from Google over HTTPS, so its claims are checked, not its signature.
      const claims = JSON.parse(Buffer.from(body.id_token.split('.')[1], 'base64url').toString('utf8'));
      const valid = ['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) && claims.aud === id
        && claims.exp * 1000 > Date.now() && claims.nonce === attempt.nonce && claims.sub && claims.email && claims.email_verified;
      if (!valid) throw new Error('Google’s answer could not be verified');
      const data = read();
      // The first account to sign in owns this installation, because the saved sign-ins and projects are theirs.
      // An account made here with the same (Google-verified) address is the same person.
      const same = data.owner && (data.owner.sub ? data.owner.sub === claims.sub : data.owner.email === String(claims.email).toLowerCase());
      if (data.owner && !same) throw new Error(`This TaskFixer belongs to ${maskEmail(data.owner.email)}. Sign in with that account.`);
      return startSession(data, { ...data.owner, sub: String(claims.sub), email: String(claims.email).toLowerCase(), name: String(claims.name || '') });
    },

    /** Returns the signed-in person, extending the session while it is in use. */
    user(token) {
      if (!token) return null;
      const data = read();
      const session = live(data.sessions).find((s) => s.hash === sha(token));
      if (!session || !data.owner) return null;
      const renewed = session.expires - Date.now() < (SESSION_DAYS - 1) * DAY;
      if (renewed) {
        session.expires = Date.now() + SESSION_DAYS * DAY;
        save(data);
      }
      return { email: data.owner.email, name: data.owner.name, renewed };
    },

    anyoneSignedIn: () => live(read().sessions).length > 0,

    logout(token) {
      if (!token) return;
      const data = read();
      save({ ...data, sessions: live(data.sessions).filter((s) => s.hash !== sha(token)) });
    },
  };
}
