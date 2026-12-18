/** Small in-memory rate limiter: `max` tries per `windowMs` for each key. Enough for one server process. */
export function createLimiter() {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.reset <= now) hits.delete(key);
  }, 5 * 60_000);
  sweep.unref();
  return {
    /** Counts one try. Throws (status 429) when the key has used up its tries. */
    hit(key, max, windowMs, message = 'Too many tries. Wait a few minutes and try again.') {
      const now = Date.now();
      let entry = hits.get(key);
      if (!entry || entry.reset <= now) { entry = { count: 0, reset: now + windowMs }; hits.set(key, entry); }
      entry.count += 1;
      if (entry.count > max) {
        const err = new Error(message);
        err.status = 429;
        err.retryAfter = Math.ceil((entry.reset - now) / 1000);
        throw err;
      }
    },
    clear(key) { hits.delete(key); },
  };
}
