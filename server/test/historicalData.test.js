import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistoricalDataLoader } from '../src/historicalData.js';

test('serializes duplicate historical requests and caches successful candles', async () => {
  let calls = 0;
  const load = createHistoricalDataLoader({
    fetchCandles: async params => { calls += 1; return { token: params.token }; },
    minIntervalMs: 0,
    cacheTtlMs: 10000
  });
  const [first, second] = await Promise.all([
    load('ABC', { token: 'ABC' }),
    load('ABC', { token: 'ABC' })
  ]);
  const third = await load('ABC', { token: 'ABC' });
  assert.deepEqual(first, { token: 'ABC' });
  assert.deepEqual(second, first);
  assert.deepEqual(third, first);
  assert.equal(calls, 1);
});

test('retries Kotak historical rate-limit responses with exponential backoff', async () => {
  let calls = 0;
  let clock = 1000;
  const waits = [];
  const load = createHistoricalDataLoader({
    fetchCandles: async () => {
      calls += 1;
      if (calls < 3) throw new Error('too many request received');
      return { data: { candles: [] } };
    },
    minIntervalMs: 0,
    maxRetries: 3,
    baseRateLimitCooldownMs: 1000,
    now: () => clock,
    sleep: async ms => { waits.push(ms); clock += ms; }
  });
  const result = await load('RATE', {});
  assert.deepEqual(result, { data: { candles: [] } });
  assert.equal(calls, 3);
  assert.deepEqual(waits, [1000, 2000]);
});

test('does not retry non-rate-limit historical errors', async () => {
  let calls = 0;
  const load = createHistoricalDataLoader({
    fetchCandles: async () => { calls += 1; throw new Error('Invalid instrument token'); },
    minIntervalMs: 0,
    sleep: async () => {}
  });
  await assert.rejects(load('BAD', {}), /Invalid instrument token/);
  assert.equal(calls, 1);
});

test('applies a shared adaptive cooldown after a Kotak throttle response', async () => {
  let calls = 0;
  let clock = 1000;
  const waits = [];
  const load = createHistoricalDataLoader({
    fetchCandles: async () => {
      calls += 1;
      if (calls === 1) throw new Error('HTTP 429 too many requests');
      return { data: { candles: [] } };
    },
    minIntervalMs: 0,
    baseRateLimitCooldownMs: 15000,
    now: () => clock,
    sleep: async ms => { waits.push(ms); clock += ms; }
  });
  await load('THROTTLED', {});
  const stats = load.getStats();
  assert.equal(calls, 2);
  assert.ok(waits.includes(15000));
  assert.equal(stats.rateLimits, 1);
  assert.equal(stats.retries, 1);
  assert.equal(stats.cooldownRemainingMs, 0);
});
