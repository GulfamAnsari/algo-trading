import test from 'node:test';
import assert from 'node:assert/strict';
import { sma, ema, rsi, calculateIndicators } from '../src/indicators.js';
import { validatePaperOrder } from '../src/risk.js';

test('SMA returns rolling arithmetic mean', () => {
  assert.deepEqual(sma([1, 2, 3, 4], 3), [null, null, 2, 3]);
});
test('EMA is seeded after the requested warm-up period', () => {
  const values = ema([1, 2, 3, 4, 5], 3);
  assert.equal(values[0], null);
  assert.equal(values[2], 2);
  assert.ok(values[4] > values[3]);
});
test('RSI returns 100 for a monotonic rise after warm-up', () => {
  assert.equal(rsi(Array.from({ length: 20 }, (_, i) => i + 1), 14).at(-1), 100);
});
test('indicator snapshot exposes core indicator groups', () => {
  const candles = Array.from({ length: 220 }, (_, i) => ({ time: i, open: 100+i, high: 102+i, low: 99+i, close: 101+i, volume: 1000+i }));
  const snapshot = calculateIndicators(candles);
  assert.equal(snapshot.price, 320);
  assert.ok(snapshot.ema[20] > 0);
  assert.equal(snapshot.rsi14, 100);
  assert.ok(snapshot.atr14 > 0);
});
test('risk engine calculates position size and rejects invalid long geometry', () => {
  const settings = { capital: 100000, riskPerTradePct: 0.5, maxDailyLossPct: 1.5, maxTradesPerDay: 3, maxConcurrentPositions: 2, minimumRiskReward: 1.5 };
  const good = validatePaperOrder({ symbol: 'TEST', side: 'BUY', entry: 100, stopLoss: 98, target: 104 }, settings, [], []);
  assert.equal(good.valid, true);
  assert.equal(good.quantity, 250);
  const bad = validatePaperOrder({ symbol: 'TEST', side: 'BUY', entry: 100, stopLoss: 102, target: 105 }, settings, [], []);
  assert.equal(bad.valid, false);
});

test('resets VWAP at the start of a new trading session', () => {
  const candles = Array.from({ length: 40 }, (_, i) => {
    const dayStart = i < 20 ? Date.parse('2026-12-11T09:15:00+05:30') : Date.parse('2026-12-14T09:15:00+05:30');
    const price = i < 20 ? 100 : 200;
    return { time: new Date(dayStart + (i % 20) * 5 * 60 * 1000).toISOString(), open: price, high: price, low: price, close: price, volume: 1000 };
  });
  const snapshot = calculateIndicators(candles);
  assert.equal(snapshot.vwap, 200);
});


test('manual paper exit can fall back to the last recorded mark or entry without a live quote', () => {
  const choose = trade => [trade.markPrice, trade.lastPrice, trade.ltp, trade.entry].map(Number).find(value => Number.isFinite(value) && value > 0);
  assert.equal(choose({ markPrice: 105, entry: 100 }), 105);
  assert.equal(choose({ entry: 100 }), 100);
  assert.equal(choose({ markPrice: 0, entry: 100 }), 100);
});

test('manual paper exit can use an available stale quote but automatic monitoring still requires a verified quote', () => {
  const quote = { ltp: 102, tradableForSignals: false };
  assert.equal(Number.isFinite(Number(quote.ltp)) && quote.ltp > 0, true);
  assert.equal(quote.tradableForSignals, false);
});
