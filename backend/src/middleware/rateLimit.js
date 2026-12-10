import { isExplicitTestRuntime } from '../utils/runtimeGuards.js';

// Small in-memory fixed-window limiter for this single-process Express deployment.
// Only the same explicit, non-deployed test gate used by auth may bypass limits.
export function createRateLimiter({
  windowMs,
  max,
  message = 'Too many attempts. Please try again later.',
  maxKeys = 10_000,
  skip = () => isExplicitTestRuntime(),
  keyGenerator = (req) => req.ip || req.socket?.remoteAddress || 'unknown',
}) {
  if (!Number.isSafeInteger(windowMs) || windowMs <= 0) throw new TypeError('windowMs must be a positive integer');
  if (!Number.isSafeInteger(max) || max <= 0) throw new TypeError('max must be a positive integer');

  const hits = new Map();

  return function rateLimit(req, res, next) {
    if (skip(req)) return next();

    const now = Date.now();
    const key = String(keyGenerator(req) || 'unknown');
    let entry = hits.get(key);

    if (!entry || entry.resetAt <= now) {
      if (!entry && hits.size >= maxKeys) {
        for (const [storedKey, storedEntry] of hits) {
          if (storedEntry.resetAt <= now) hits.delete(storedKey);
        }
        // Bound memory under high-cardinality source traffic. Fail closed until a slot expires.
        if (hits.size >= maxKeys) {
          res.set('Retry-After', '60');
          return res.status(429).json({ error: message });
        }
      }
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;
    if (entry.count > max) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      return res.status(429).json({ error: message });
    }

    next();
  };
}
