// Small in-memory limiter: at most `max` hits per key (for example an IP address) in each `windowMs`.
function createLimiter({ max, windowMs, now = () => Date.now() }) {
  const buckets = new Map(); // key -> { start, count }
  let lastClean = now();
  return {
    // Returns { ok, retryAfterMs }.
    hit(key) {
      const t = now();
      if (t - lastClean > windowMs * 2) {
        for (const [k, b] of buckets) if (t - b.start >= windowMs) buckets.delete(k);
        lastClean = t;
      }
      let b = buckets.get(key);
      if (!b || t - b.start >= windowMs) {
        b = { start: t, count: 0 };
        buckets.set(key, b);
      }
      b.count += 1;
      if (b.count > max) return { ok: false, retryAfterMs: Math.max(0, b.start + windowMs - t) };
      return { ok: true, retryAfterMs: 0 };
    },
    size: () => buckets.size,
  };
}
module.exports = { createLimiter };
