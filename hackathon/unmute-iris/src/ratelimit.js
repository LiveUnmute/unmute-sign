// Fixed-window rate limiter, per key (for example "recognize:203.0.113.5").
export function createRateLimiter({ now = Date.now } = {}) {
  const windows = new Map();

  return {
    hit(key, limit, windowMs) {
      const t = now();
      if (windows.size > 10_000) {
        for (const [k, w] of windows) if (t >= w.resetAt) windows.delete(k);
      }
      let w = windows.get(key);
      if (!w || t >= w.resetAt) {
        w = { count: 0, resetAt: t + windowMs };
        windows.set(key, w);
      }
      w.count += 1;
      if (w.count > limit) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((w.resetAt - t) / 1000)) };
      }
      return { allowed: true, retryAfterSec: 0 };
    },
  };
}
