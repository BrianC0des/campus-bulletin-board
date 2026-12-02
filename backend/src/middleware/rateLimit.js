// Minimal in-memory fixed-window rate limiter (single-process; no external dependency).
// Skipped under NODE_ENV=test so the integration suites are unaffected.
export function createRateLimiter({ windowMs, max, message = 'Too many attempts. Please try again later.' }) {
  const hits = new Map();

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, Math.max(windowMs, 60_000));
  sweep.unref?.();

  return function rateLimit(req, res, next) {
    if (process.env.NODE_ENV === 'test') return next();
    const now = Date.now();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ error: message });
    }
    next();
  };
}
