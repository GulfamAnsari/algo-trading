// Shared, rate-limited historical-candle loader for Kotak Neo.
// Serializes requests across concurrent scanner invocations, retries rate-limit
// responses, and briefly caches successful responses to avoid duplicate scans.
export function createHistoricalDataLoader({
  fetchCandles,
  minIntervalMs = 350,
  cacheTtlMs = 240000,
  maxRetries = 3,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  now = () => Date.now()
}) {
  if (typeof fetchCandles !== 'function') throw new Error('fetchCandles must be a function.');
  const cache = new Map();
  const inFlight = new Map();
  let queue = Promise.resolve();
  let lastRequestAt = 0;

  const isRateLimitError = error => {
    const message = String(error?.message || error || '');
    return /too many requests?|rate.?limit|http\\s*429|\\b429\\b/i.test(message);
  };

  const enqueue = params => {
    const task = queue.then(async () => {
      const waitMs = Math.max(0, minIntervalMs - (now() - lastRequestAt));
      if (waitMs) await sleep(waitMs);
      let attempt = 0;
      while (true) {
        lastRequestAt = now();
        try {
          return await fetchCandles(params);
        } catch (error) {
          if (!isRateLimitError(error) || attempt >= maxRetries) throw error;
          const backoffMs = Math.min(8000, 1000 * (2 ** attempt));
          attempt += 1;
          await sleep(backoffMs);
        }
      }
    });
    queue = task.catch(() => undefined);
    return task;
  };

  return async (key, params) => {
    const cached = cache.get(key);
    if (cached && now() - cached.at < cacheTtlMs) return cached.value;
    if (inFlight.has(key)) return inFlight.get(key);
    const pending = enqueue(params).then(value => {
      cache.set(key, { value, at: now() });
      return value;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
    return pending;
  };
}
