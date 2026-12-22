import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { createLimiter } from './limiter.js';
import { emailTemplate } from './mailer.js';

/*
 * Accounts for the hosted TaskFixer: email + password, or Google. Passwords are kept only as salted scrypt
 * hashes. Session, reset and verification tokens are random; only their SHA-256 is stored, so a copy of the
 * data files cannot be used to sign in. Sessions live on the server and can be ended at any time.
 */
const COOKIE_NAME = 'tf_session';
const OAUTH_COOKIE = 'tf_oauth';
const SESSION_DAYS = 30;
const IDLE_DAYS = 14;
const DAY = 24 * 60 * 60_000;
const scrypt = promisify(crypto.scrypt);
const GOOGLE = { authUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token' };
const COMMON = new Set(['password', '12345678', '123456789', '1234567890', 'qwertyui', 'qwertyuiop', 'iloveyou', 'admin123', 'letmein1', 'welcome1', 'abc12345', 'password1']);

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('base64url');
const random = (n = 32) => crypto.randomBytes(n).toString('base64url');
const fail = (message, status = 400, code) => Object.assign(new Error(message), { status, code });
// Recovery codes reset a forgotten password without any mail service. No look-alike characters (0/O, 1/I).
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newRecoveryCode = () => Array.from({ length: 16 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('').match(/.{4}/g).join('-');
const codeHash = (v) => sha(String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
const normEmail = (v) => String(v || '').trim().toLowerCase();
const isEmail = (v) => v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

/** A missing file is an empty list. A file that exists but cannot be read is never treated as empty: that would erase every account on the next save. */
function readJson(file, fallback) {
  for (const candidate of [file, `${file}.bak`]) {
    let text;
    try { text = fs.readFileSync(candidate, 'utf8'); } catch (err) {
      if (err.code === 'ENOENT') continue;
      throw fail('Account storage could not be read. Please try again in a moment.', 503);
    }
    try { return JSON.parse(text); } catch { /* try the previous copy */ }
  }
  if (fs.existsSync(file)) throw fail('Account storage is damaged. Restore it from a backup before anyone signs in.', 503);
  return fallback;
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${random(6)}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, JSON.stringify(data, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.renameSync(tmp, file);
}
function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(part.slice(idx + 1).trim()); } catch { /* ignore a broken cookie */ }
  }
  return out;
}

/** Returns a list of problems (empty when the password is acceptable). */
export function passwordProblems(password, identifier = '') {
  const pw = String(password ?? '');
  const problems = [];
  if (pw.length < 8) problems.push('Use at least 8 characters');
  if (pw.length > 128) problems.push('Use at most 128 characters');
  if (!(/[a-z]/i.test(pw) && /[^a-z]/i.test(pw))) problems.push('Mix letters with numbers or symbols');
  if (COMMON.has(pw.toLowerCase())) problems.push('That password is too common');
  if (identifier && pw.toLowerCase() === String(identifier).toLowerCase()) problems.push('Do not use your email as your password');
  return problems;
}

export function createUserAuth(dataDir, options = {}) {
  const { secret: givenSecret = '', signupCode = '', mailer = null, publicUrl = '', google = {}, fetchImpl = fetch, ownerResetCode = '', codeMailer = null } = options;
  // The person running the server can reset anyone's password with this. A short one is ignored: it could be guessed.
  const ownerHash = String(ownerResetCode).trim().length >= 16 ? sha(String(ownerResetCode).trim()) : '';
  const usersFile = path.join(dataDir, 'users.json');
  const sessionsFile = path.join(dataDir, 'sessions.json');
  const limiter = createLimiter();
  const pendingGoogle = new Map();
  const mailOn = !!mailer?.enabled;
  const googleOn = !!(google.clientId && google.clientSecret);

  const users = () => { const list = readJson(usersFile, []); return Array.isArray(list) ? list : []; };
  const saveUsers = (list) => writeJson(usersFile, list);
  const sessions = () => { const list = readJson(sessionsFile, []); return (Array.isArray(list) ? list : []).filter((s) => s.expires > Date.now() && s.last + IDLE_DAYS * DAY > Date.now()); };
  const saveSessions = (list) => writeJson(sessionsFile, list);
  const byId = (id) => users().find((u) => u.id === id);
  const view = (u) => ({ id: u.id, username: u.username, email: u.email || '', name: u.name || '' });

  async function hash(password, salt) {
    return (await scrypt(String(password), salt, 64, { N: 16384, r: 8, p: 1 })).toString('hex');
  }
  async function checkHash(password, user) {
    const given = Buffer.from(await hash(password, user?.salt || 'x'.repeat(32)), 'hex');
    const expected = Buffer.from(user?.passwordHash || '0'.repeat(128), 'hex');
    return !!user?.passwordHash && given.length === expected.length && crypto.timingSafeEqual(given, expected);
  }

  async function sendMail(to, kind, token) {
    const url = publicUrl;
    if (!mailOn) throw fail('Email is not set up on this server, so this cannot be sent.', 503);
    if (!url) throw fail('The server has no public address set (PUBLIC_URL), so email links cannot be made.', 503);
    const link = `${url.replace(/\/$/, '')}/#/${kind}?token=${encodeURIComponent(token)}`;
    const content = kind === 'verify'
      ? { heading: 'Confirm your email', intro: 'Press the button to confirm your email address and finish creating your TaskFixer account. The link works for 24 hours.', button: 'Confirm email', outro: 'If you did not create an account, you can ignore this email.' }
      : { heading: 'Reset your password', intro: 'Press the button to choose a new password. The link works for 1 hour and can be used once.', button: 'Choose a new password', outro: 'If you did not ask for this, ignore this email. Your password has not changed.' };
    await mailer.send({ to, subject: content.heading, ...emailTemplate({ ...content, link }) });
  }
  function issueToken(user, kind, ttlMs) {
    const token = random();
    user.tokens = (user.tokens || []).filter((t) => t.kind !== kind && t.expires > Date.now());
    user.tokens.push({ kind, hash: sha(token), expires: Date.now() + ttlMs });
    return token;
  }
  function takeToken(list, kind, token) {
    const wanted = sha(token || '');
    for (const user of list) {
      const found = (user.tokens || []).find((t) => t.kind === kind && t.expires > Date.now() && t.hash === wanted);
      if (found) { user.tokens = user.tokens.filter((t) => t !== found); return user; }
    }
    return null;
  }

  // ---- sessions
  function createSession(user, req) {
    const token = random();
    const now = Date.now();
    const list = sessions();
    list.push({ id: random(9), hash: sha(token), userId: user.id, created: now, last: now, expires: now + SESSION_DAYS * DAY, agent: String(req?.headers?.['user-agent'] || '').slice(0, 120) });
    // Keep at most 10 sessions per person: the oldest ones end first.
    const mine = list.filter((s) => s.userId === user.id).sort((a, b) => b.created - a.created).slice(10);
    saveSessions(list.filter((s) => !mine.includes(s)));
    return token;
  }
  let lastTouch = 0;
  function readSession(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    if (!token || token.length > 200) return null;
    const list = sessions();
    const wanted = sha(token);
    const session = list.find((s) => s.hash === wanted);
    if (!session) return null;
    const user = byId(session.userId);
    if (!user) return null;
    if (Date.now() - session.last > 10 * 60_000 && Date.now() - lastTouch > 1000) { session.last = Date.now(); lastTouch = Date.now(); saveSessions(list); }
    return { ...view(user), sessionId: session.id };
  }
  const secure = (req) => (req.headers['x-forwarded-proto'] === 'https' || req.secure ? '; Secure' : '');
  function setCookie(res, token, req) {
    res.append('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure(req)}`);
  }
  function clearCookie(res, req) {
    res.append('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${req ? secure(req) : ''}`);
  }
  function endSession(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    if (token) saveSessions(sessions().filter((s) => s.hash !== sha(token)));
  }
  const endAllSessions = (userId, keepId) => saveSessions(sessions().filter((s) => s.userId !== userId || s.id === keepId));

  // ---- email + password
  async function register(input, ctx = {}) {
    limiter.hit(`register:${ctx.ip}`, 10, 60 * 60_000);
    const { password, inviteCode } = input;
    const identifier = normEmail(input.email || input.username);
    if (signupCode && String(inviteCode || '').trim() !== signupCode) throw fail('A valid invite code is required to create an account', 403);
    const legacy = !identifier.includes('@');
    if (legacy) {
      if (!/^[a-z0-9._-]{3,32}$/.test(identifier)) throw fail('Enter a valid email address');
    } else if (!isEmail(identifier)) throw fail('Enter a valid email address');
    const problems = passwordProblems(password, identifier);
    if (problems.length) throw fail(problems.join('. '));
    const list = users();
    if (list.some((u) => u.username === identifier || u.email === identifier)) {
      // Do not reveal whether an address has an account; the person gets the same answer either way.
      if (!legacy && mailOn) return { user: null, needsVerification: true };
      throw fail('An account with this email already exists. Sign in instead.', 409);
    }
    const salt = random(16);
    const user = {
      id: crypto.randomBytes(8).toString('hex'), username: identifier, email: legacy ? '' : identifier,
      name: String(input.name || '').trim().slice(0, 80), salt, passwordHash: await hash(password, salt),
      emailVerified: legacy || !mailOn, createdAt: new Date().toISOString(),
    };
    const needsVerification = !legacy && mailOn;
    // Shown once, at sign-up. Only its hash is kept.
    // Not needed when a code can be emailed.
    const recoveryCode = needsVerification || codeMailer ? undefined : newRecoveryCode();
    if (recoveryCode) user.recoveryHash = codeHash(recoveryCode);
    if (needsVerification) {
      const token = issueToken(user, 'verify', DAY);
      list.push(user);
      saveUsers(list);
      await sendMail(user.email, 'verify', token).catch(() => { /* the person can ask for another email */ });
      return { user: null, needsVerification: true };
    }
    list.push(user);
    saveUsers(list);
    return { user: view(user), needsVerification: false, recoveryCode };
  }

  async function login(input, ctx = {}) {
    const identifier = normEmail(input.identifier || input.email || input.username);
    limiter.hit(`login-ip:${ctx.ip}`, 30, 15 * 60_000);
    limiter.hit(`login:${identifier}`, 8, 15 * 60_000, 'Too many wrong tries for this account. Wait 15 minutes, or reset your password.');
    const all = users();
    const user = all.find((u) => u.username === identifier || u.email === identifier);
    const ok = await checkHash(input.password, user);
    if (!user) {
      throw fail(all.length
        ? 'No account was found for that email. Check the spelling, or create an account.'
        : 'This server has no saved accounts. If you registered before, the server may have lost its saved data after a restart. Create the account again, and ask the owner to attach a persistent disk.', 401, 'no_account');
    }
    if (!ok) {
      if (!user.passwordHash) throw fail('This account signs in with Google. Use "Continue with Google", or reset the password to add one.', 401, 'no_password');
      throw fail('That password is not correct. Try again, or use "Forgot password".', 401, 'bad_password');
    }
    if (!user.emailVerified) throw fail('Confirm your email first. Check your inbox, or ask for a new link.', 403, 'unverified');
    limiter.clear(`login:${identifier}`);
    return view(user);
  }

  async function forgot(emailInput, ctx = {}) {
    limiter.hit(`forgot:${ctx.ip}`, 10, 60 * 60_000);
    const email = normEmail(emailInput);
    if (!isEmail(email)) throw fail('Enter a valid email address');
    if (!mailOn) throw fail('Password reset email is not set up on this server. Ask its owner to reset your password.', 503);
    limiter.hit(`forgot:${email}`, 3, 60 * 60_000);
    const list = users();
    const user = list.find((u) => u.email === email);
    if (user) {
      const token = issueToken(user, 'reset', 60 * 60_000);
      saveUsers(list);
      await sendMail(email, 'reset', token).catch(() => {});
    }
    // The same answer whether or not the address has an account.
  }

  async function reset(token, password) {
    const list = users();
    const user = takeToken(list, 'reset', token);
    if (!user) throw fail('This reset link is invalid or has expired. Ask for a new one.', 400);
    const problems = passwordProblems(password, user.email);
    if (problems.length) throw fail(problems.join('. '));
    user.salt = random(16);
    user.passwordHash = await hash(password, user.salt);
    user.emailVerified = true;
    saveUsers(list);
    endAllSessions(user.id);
  }

  /** Forgot password without email: the recovery code (or the server owner's code) proves it. Each recovery code works once. */
  async function recover(input, ctx = {}) {
    const email = normEmail(input.email);
    limiter.hit(`recover-ip:${ctx.ip}`, 10, 60 * 60_000);
    limiter.hit(`recover:${email}`, 5, 60 * 60_000, 'Too many wrong tries for this account. Wait an hour.');
    const problems = passwordProblems(input.password, email);
    if (problems.length) throw fail(problems.join('. '));
    const list = users();
    const user = list.find((u) => u.email === email || u.username === email);
    const given = Buffer.from(codeHash(input.code));
    const expected = Buffer.from(user?.recoveryHash || codeHash(random()));
    // One answer for a wrong email and a wrong code.
    const own = crypto.timingSafeEqual(given, expected) && !!user?.recoveryHash;
    const byOwner = !!ownerHash && crypto.timingSafeEqual(Buffer.from(sha(String(input.code || '').trim())), Buffer.from(ownerHash));
    if (!user || !(own || byOwner)) throw fail('That email and code do not match.', 400);
    // After an owner reset the person's own code stays as it was, so the owner never sees one of theirs.
    const recoveryCode = own ? newRecoveryCode() : undefined;
    if (recoveryCode) user.recoveryHash = codeHash(recoveryCode);
    if (byOwner) user.emailVerified = true;
    user.salt = random(16);
    user.passwordHash = await hash(input.password, user.salt);
    saveUsers(list);
    endAllSessions(user.id);
    limiter.clear(`recover:${email}`);
    limiter.clear(`login:${email}`);
    return { recoveryCode };
  }
  /** A signed-in person makes (or replaces) their code. The password is asked, so a borrowed screen is not enough. */
  async function makeRecoveryCode(id, password) {
    const list = users();
    const u = list.find((x) => x.id === id);
    if (!u) throw fail('Account not found', 404);
    limiter.hit(`code:${id}`, 8, 15 * 60_000);
    if (u.passwordHash && !(await checkHash(password, u))) throw fail('Your password is not right', 400);
    const recoveryCode = newRecoveryCode();
    u.recoveryHash = codeHash(recoveryCode);
    saveUsers(list);
    return { recoveryCode };
  }

  // ---- forgot password with a 6-digit code by email
  async function sendCode(emailInput, ctx = {}) {
    if (!codeMailer) throw fail('Emailed codes are not set up on this server.', 503);
    limiter.hit(`mailcode-ip:${ctx.ip}`, 10, 60 * 60_000);
    const email = normEmail(emailInput);
    if (!isEmail(email)) throw fail('Enter a valid email address');
    limiter.hit(`mailcode:${email}`, 3, 60 * 60_000, 'Too many codes were asked for. Wait an hour.');
    limiter.hit(`mailcode-day:${email}`, 8, DAY, 'Too many codes were asked for today. Try again tomorrow.');
    const list = users();
    const user = list.find((u) => u.email === email);
    if (!user) return; // The same answer whether or not the address has an account.
    const code = String(crypto.randomInt(1_000_000)).padStart(6, '0');
    const salt = random(16);
    user.mailCode = { salt, hash: sha(`${salt}:${code}`), expires: Date.now() + 10 * 60_000, tries: 0 };
    saveUsers(list);
    // Not awaited, so the answer takes as long for an unknown address.
    codeMailer.send(email, code).catch((err) => console.error('reset code mail:', err.message));
  }
  async function resetWithCode(input, ctx = {}) {
    limiter.hit(`coderesets-ip:${ctx.ip}`, 30, 60 * 60_000);
    const email = normEmail(input.email);
    const problems = passwordProblems(input.password, email);
    if (problems.length) throw fail(problems.join('. '));
    const wrong = () => fail('That code is not right or has expired. Ask for a new one.', 400);
    const passwordSalt = random(16);
    const passwordHash = await hash(input.password, passwordSalt);
    // Read after the slow step, so tries made at the same moment cannot share one count.
    const list = users();
    const user = list.find((u) => u.email === email);
    const saved = user?.mailCode;
    if (!saved || saved.expires < Date.now() || saved.tries >= 5) throw wrong();
    const given = sha(`${saved.salt}:${String(input.code || '').replace(/\D/g, '')}`);
    if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(saved.hash))) {
      saved.tries += 1;
      saveUsers(list);
      throw wrong();
    }
    delete user.mailCode;
    user.salt = passwordSalt;
    user.passwordHash = passwordHash;
    user.emailVerified = true;
    saveUsers(list);
    endAllSessions(user.id);
    limiter.clear(`login:${email}`);
  }

  function verifyEmail(token) {
    const list = users();
    const user = takeToken(list, 'verify', token);
    if (!user) throw fail('This confirmation link is invalid or has expired.', 400);
    user.emailVerified = true;
    saveUsers(list);
    return view(user);
  }

  async function resend(emailInput, ctx = {}) {
    limiter.hit(`resend:${ctx.ip}`, 10, 60 * 60_000);
    const email = normEmail(emailInput);
    if (!mailOn) throw fail('Email is not set up on this server.', 503);
    limiter.hit(`resend:${email}`, 3, 60 * 60_000);
    const list = users();
    const user = list.find((u) => u.email === email && !u.emailVerified);
    if (user) { const token = issueToken(user, 'verify', DAY); saveUsers(list); await sendMail(email, 'verify', token).catch(() => {}); }
  }

  // ---- account settings
  function profile(id, currentSession) {
    const u = byId(id);
    if (!u) throw fail('Account not found', 404);
    return {
      ...view(u), emailVerified: !!u.emailVerified, hasPassword: !!u.passwordHash, hasRecoveryCode: !!u.recoveryHash, google: !!u.googleSub, createdAt: u.createdAt,
      sessions: sessions().filter((s) => s.userId === id).sort((a, b) => b.last - a.last).map((s) => ({ id: s.id, agent: s.agent, created: s.created, last: s.last, current: s.id === currentSession })),
    };
  }
  function updateName(id, name) {
    const list = users();
    const u = list.find((x) => x.id === id);
    if (!u) throw fail('Account not found', 404);
    u.name = String(name || '').trim().slice(0, 80);
    saveUsers(list);
  }
  async function changePassword(id, current, next, keepSession) {
    const list = users();
    const u = list.find((x) => x.id === id);
    if (!u) throw fail('Account not found', 404);
    limiter.hit(`pw:${id}`, 8, 15 * 60_000);
    if (u.passwordHash && !(await checkHash(current, u))) throw fail('Your current password is not right', 400);
    const problems = passwordProblems(next, u.email);
    if (problems.length) throw fail(problems.join('. '));
    u.salt = random(16);
    u.passwordHash = await hash(next, u.salt);
    saveUsers(list);
    endAllSessions(id, keepSession);
  }
  const revokeOthers = (id, keepSession) => endAllSessions(id, keepSession);
  async function deleteAccount(id, password) {
    const list = users();
    const u = list.find((x) => x.id === id);
    if (!u) throw fail('Account not found', 404);
    limiter.hit(`del:${id}`, 5, 15 * 60_000);
    if (u.passwordHash && !(await checkHash(password, u))) throw fail('Your password is not right', 400);
    saveUsers(list.filter((x) => x.id !== id));
    endAllSessions(id);
  }

  // ---- Google (authorization code flow with PKCE; the client secret never leaves the server)
  function googleStart(req, inviteCode) {
    if (!googleOn) throw fail('Google sign-in is not set up on this server.', 503);
    if (signupCode && String(inviteCode || '').trim() && String(inviteCode).trim() !== signupCode) throw fail('That invite code is not right', 403);
    const state = random(24);
    const verifier = random(48);
    const nonce = random(24);
    for (const [k, v] of pendingGoogle) if (v.expires < Date.now()) pendingGoogle.delete(k);
    if (pendingGoogle.size > 500) throw fail('Too many sign-ins at once. Try again in a minute.', 429);
    pendingGoogle.set(state, { verifier, browser: sha(nonce), expires: Date.now() + 10 * 60_000, invited: !!signupCode && String(inviteCode || '').trim() === signupCode });
    const redirectUri = `${(publicUrl || '').replace(/\/$/, '')}/api/auth/google/callback`;
    const url = `${GOOGLE.authUrl}?${new URLSearchParams({
      client_id: google.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', state,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account',
    })}`;
    return { url, cookie: `${OAUTH_COOKIE}=${nonce}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secure(req)}` };
  }
  async function googleFinish(query, req) {
    if (!googleOn) throw fail('Google sign-in is not set up on this server.', 503);
    const pending = pendingGoogle.get(String(query.state || ''));
    pendingGoogle.delete(String(query.state || ''));
    const nonce = parseCookies(req.headers.cookie)[OAUTH_COOKIE] || '';
    if (!pending || pending.expires < Date.now() || pending.browser !== sha(nonce)) throw fail('This sign-in expired. Please try again.');
    if (query.error || !query.code) throw fail('Google sign-in was cancelled.');
    const redirectUri = `${(publicUrl || '').replace(/\/$/, '')}/api/auth/google/callback`;
    const res = await fetchImpl(GOOGLE.tokenUrl, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({ code: String(query.code), client_id: google.clientId, client_secret: google.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: pending.verifier }),
    });
    const tokens = await res.json().catch(() => ({}));
    if (!res.ok || !tokens.id_token) throw fail('Google did not accept the sign-in. Please try again.');
    // The ID token comes straight from Google over TLS; its claims are still checked.
    let claims;
    try { claims = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString('utf8')); } catch { throw fail('Google sent an unreadable answer.'); }
    if (claims.aud !== google.clientId || !['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) || claims.exp * 1000 < Date.now()) throw fail('Google sign-in could not be verified.');
    const email = normEmail(claims.email);
    if (!claims.sub || !isEmail(email) || claims.email_verified !== true) throw fail('Your Google email address is not verified.');
    const list = users();
    let user = list.find((u) => u.googleSub === claims.sub) || list.find((u) => u.email === email);
    if (user) {
      if (!user.googleSub) {
        // Linking by email. If that account was never confirmed, whoever made it may not own the address: drop its password.
        if (!user.emailVerified) { delete user.passwordHash; delete user.salt; }
        user.googleSub = claims.sub;
      }
      user.emailVerified = true;
      if (!user.name && claims.name) user.name = String(claims.name).slice(0, 80);
    } else {
      if (signupCode && !pending.invited) throw fail('Creating an account needs an invite code. Enter it on the sign-in page, then continue with Google.', 403);
      user = { id: crypto.randomBytes(8).toString('hex'), username: email, email, name: String(claims.name || '').slice(0, 80), googleSub: claims.sub, emailVerified: true, createdAt: new Date().toISOString() };
      list.push(user);
    }
    saveUsers(list);
    return view(user);
  }

  return {
    inviteRequired: !!signupCode, mailEnabled: mailOn, googleEnabled: googleOn, ownerReset: !!ownerHash, emailCode: !!codeMailer,
    register, login, forgot, reset, recover, makeRecoveryCode, sendCode, resetWithCode, verifyEmail, resend,
    createSession, readSession, setCookie, clearCookie, endSession,
    profile, updateName, changePassword, revokeOthers, deleteAccount,
    googleStart, googleFinish, clearOauthCookie: (res) => res.append('Set-Cookie', `${OAUTH_COOKIE}=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0`),
    limiter, passwordProblems,
  };
}
