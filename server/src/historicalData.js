// Shared historical-candle queue for every Kotak consumer (scanner and chart).
// A successful response is cached; throttling increases the global cooldown so the
// next instrument does not immediately repeat the provider failure.
export function createHistoricalDataLoader({
  fetchCandles,
  minIntervalMs = 1200,
  cacheTtlMs = 240000,
  maxRetries = 3,
  baseRateLimitCooldownMs = 15000,
  maxRateLimitCooldownMs = 60000,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  now = () => Date.now()
}) {
  if (typeof fetchCandles !== 'function') throw new Error('fetchCandles must be a function.');
  const cache = new Map();
  const inFlight = new Map();
  let queue = Promise.resolve();
  let lastRequestAt = 0;
  let blockedUntil = 0;
  let consecutiveRateLimits = 0;
  let metrics = { requests: 0, cacheHits: 0, retries: 0, rateLimits: 0, failures: 0, lastError: null };

  const isRateLimitError = error => /too many requests?|rate.?limit|http\\s*429|\\b429\\b/i.test(String(error?.message || error || ''));

  const enqueue = params => {
    const task = queue.then(async () => {
      const waitForSlot = async () => {
        const waitMs = Math.max(blockedUntil - now(), minIntervalMs - (now() - lastRequestAt), 0);
        if (waitMs) await sleep(waitMs);
      };
      await waitForSlot();
      let attempt = 0;
      while (true) {
        lastRequestAt = now();
        metrics.requests += 1;
        try {
          const value = await fetchCandles(params);
          consecutiveRateLimits = 0;
          metrics.lastError = null;
          return value;
        } catch (error) {
          metrics.failures += 1;
          metrics.lastError = String(error?.message || error);
          if (!isRateLimitError(error)) throw error;
          metrics.rateLimits += 1;
          consecutiveRateLimits += 1;
          const cooldown = Math.min(maxRateLimitCooldownMs, baseRateLimitCooldownMs * (2 ** (consecutiveRateLimits - 1)));
          blockedUntil = Math.max(blockedUntil, now() + cooldown);
          if (attempt >= maxRetries) throw error;
          metrics.retries += 1;
          attempt += 1;
          await waitForSlot();
        }
      }
    });
    queue = task.catch(() => undefined);
    return task;
  };

  const load = (key, params) => {
    const cached = cache.get(key);
    if (cached && now() - cached.at < cacheTtlMs) {
      metrics.cacheHits += 1;
      return Promise.resolve(cached.value);
    }
    if (inFlight.has(key)) return inFlight.get(key);
    const pending = enqueue(params).then(value => {
      cache.set(key, { value, at: now() });
      return value;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
    return pending;
  };
  load.getStats = () => ({ ...metrics, queued: inFlight.size, cooldownRemainingMs: Math.max(0, blockedUntil - now()), minIntervalMs, cacheTtlMs });
  load.clearCache = () => cache.clear();
  return load;
}
