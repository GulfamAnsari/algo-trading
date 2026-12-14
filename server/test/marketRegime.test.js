import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMarketRegime, marketRegimeAllows } from '../src/marketRegime.js';
const trendCandles = direction => Array.from({ length: 100 }, (_, i) => {
  const close = 100 + direction * i * 0.45 + Math.sin(i / 3) * 0.05;
  return { time: new Date(Date.UTC(2026, 11, 1, 9, i * 5)).toISOString(), open: close - direction * 0.05, high: close + 0.2, low: close - 0.2, close, volume: 1000 + i * 3 };
});
test('classifies sustained uptrend and only permits long candidates', () => {
  const regime = evaluateMarketRegime(trendCandles(1));
  assert.equal(regime.regime, 'BULLISH');
  assert.equal(marketRegimeAllows(regime, 'LONG', 80, 80), true);
  assert.equal(marketRegimeAllows(regime, 'SHORT', 99, 80), false);
});
test('classifies sustained downtrend and only permits short candidates', () => {
  const regime = evaluateMarketRegime(trendCandles(-1));
  assert.equal(regime.regime, 'BEARISH');
  assert.equal(marketRegimeAllows(regime, 'SHORT', 80, 80), true);
  assert.equal(marketRegimeAllows(regime, 'LONG', 99, 80), false);
});
test('requires a stronger score in sideways markets and fails closed when unavailable', () => {
  const sideways = { status: 'AVAILABLE', regime: 'SIDEWAYS' };
  assert.equal(marketRegimeAllows(sideways, 'LONG', 89, 80), false);
  assert.equal(marketRegimeAllows(sideways, 'LONG', 90, 80), true);
  assert.equal(marketRegimeAllows({ status: 'UNAVAILABLE' }, 'LONG', 100, 80), false);
  assert.throws(() => evaluateMarketRegime(trendCandles(1).slice(0, 49)), /at least 50/);
});
