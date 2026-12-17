import crypto from 'node:crypto';
import { cookies } from 'next/headers';

const NAME = 'tf_session';
let localSecret;

function key() {
  let secret = process.env.SESSION_SECRET;
  if (!secret) {
    if (process.env.VERCEL) throw new Error('SESSION_SECRET is not set in the Vercel project settings');
    // Running on your own computer: a random secret per start means you reconnect after a restart.
    secret = localSecret ??= (globalThis.__tfSecret ??= crypto.randomBytes(32).toString('hex'));
  }
  if (Buffer.byteLength(secret) < 32) throw new Error('SESSION_SECRET must contain at least 32 bytes');
  return crypto.createHash('sha256').update(secret).digest();
}

export function seal(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function open(token) {
  try {
    const data = Buffer.from(token, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Only this site's own pages may call the API. */
export function sameOrigin(request) {
  if (request.headers.get('x-taskfixer') !== '1') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function readKey() {
  const token = (await cookies()).get(NAME)?.value;
  return token ? open(token) : null;
}

export async function saveKey(apiKey, request) {
  const secure = request.headers.get('x-forwarded-proto') === 'https' || new URL(request.url).protocol === 'https:';
  // Session cookie: unreadable by page scripts, gone when the browser is closed.
  (await cookies()).set(NAME, seal(apiKey), { httpOnly: true, secure, sameSite: 'strict', path: '/api' });
}

export async function clearKey() {
  (await cookies()).set(NAME, '', { httpOnly: true, sameSite: 'strict', path: '/api', maxAge: 0 });
}
