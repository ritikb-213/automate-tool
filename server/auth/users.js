import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const COOKIE_NAME = 'tf_session';

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function getSecret(dataDir, given) {
  if (given || process.env.SESSION_SECRET) return given || process.env.SESSION_SECRET;
  const secretFile = path.join(dataDir, '.session-secret');
  try {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing) return existing;
  } catch {
    // Generate a new secret on first run.
  }
  const created = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(secretFile, created, 'utf8');
  return created;
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function createUserAuth(dataDir, { secret: givenSecret = '', signupCode = '' } = {}) {
  const usersFile = path.join(dataDir, 'users.json');
  const secret = getSecret(dataDir, givenSecret);

  function loadUsers() {
    const list = readJson(usersFile, []);
    return Array.isArray(list) ? list : [];
  }

  function register(username, password, inviteCode) {
    if (signupCode && String(inviteCode || '').trim() !== signupCode) throw new Error('A valid invite code is required to create an account');
    const clean = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(clean)) {
      throw new Error('Username must be 3-32 characters (letters, numbers, ., _, -)');
    }
    if (typeof password !== 'string' || password.length < 6) {
      throw new Error('Password must be at least 6 characters');
    }
    const users = loadUsers();
    if (users.some((u) => u.username === clean)) {
      throw new Error('Username already exists');
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const user = {
      id: crypto.randomBytes(8).toString('hex'),
      username: clean,
      salt,
      passwordHash: hashPassword(password, salt),
      createdAt: new Date().toISOString(),
    };
    users.push(user);
    writeJson(usersFile, users);
    return { id: user.id, username: user.username };
  }

  function verify(username, password) {
    const clean = String(username || '').trim().toLowerCase();
    const users = loadUsers();
    const user = users.find((u) => u.username === clean);
    if (!user || typeof password !== 'string') {
      throw new Error('Invalid username or password');
    }
    const expected = Buffer.from(user.passwordHash, 'hex');
    const actual = Buffer.from(hashPassword(password, user.salt), 'hex');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      throw new Error('Invalid username or password');
    }
    return { id: user.id, username: user.username };
  }

  function signSession(user) {
    const payload = Buffer.from(JSON.stringify({ id: user.id, username: user.username }), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  function readSession(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    if (!token) return null;
    const dot = token.indexOf('.');
    if (dot === -1) return null;
    const payload = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (parsed && typeof parsed.id === 'string' && typeof parsed.username === 'string') {
        return { id: parsed.id, username: parsed.username };
      }
    } catch {
      return null;
    }
    return null;
  }

  function setCookie(res, user, req) {
    const token = signSession(user);
    const secure = req.headers['x-forwarded-proto'] === 'https' || req.secure ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`);
  }

  function clearCookie(res) {
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  return { inviteRequired: !!signupCode, register, verify, readSession, setCookie, clearCookie };
}
