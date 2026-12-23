import crypto from 'node:crypto';

const TTL = 10 * 60_000;

/** One-time codes that let the connect program on a person's computer add one platform sign-in to their account. */
export function createPairing() {
  const codes = new Map();
  const clean = () => { for (const [code, v] of codes) if (v.expires < Date.now()) codes.delete(code); };
  return {
    create(userId, key) {
      clean();
      for (const [code, v] of codes) if (v.userId === userId && v.key === key) codes.delete(code);
      const code = crypto.randomBytes(18).toString('base64url');
      codes.set(code, { userId, key, expires: Date.now() + TTL });
      return code;
    },
    peek(code) { clean(); return codes.get(String(code || '')) || null; },
    take(code) { const found = this.peek(code); codes.delete(String(code || '')); return found; },
  };
}
