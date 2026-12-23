/**
 * Sliding-window limiter: at most `limit` hits per key in any `windowMs` period.
 * `now` is a parameter so tests don't need to sleep.
 */
export function createLimiter(limit, windowMs) {
  const hits = new Map();
  return function tryHit(key, now = Date.now()) {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    const allowed = recent.length < limit;
    if (allowed) recent.push(now);
    hits.set(key, recent);
    return { allowed, retryAfterMs: allowed || !recent.length ? 0 : windowMs - (now - recent[0]) };
  };
}
