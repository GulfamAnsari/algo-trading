import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreInstrument } from '../src/strategy.js';

test('does not create a signal from insufficient candles', () => {
  const result = scoreInstrument({ symbol: 'TEST', candles: [] });
  assert.equal(result.side, 'NEUTRAL');
  assert.equal(result.executable, false);
  assert.equal(result.label, 'INSUFFICIENT DATA');
});


test('creates a high-score long candidate from a sustained, valid uptrend', () => {
  const candles = Array.from({ length: 80 }, (_, i) => {
    const close = 100 + i * 0.35 + Math.sin(i / 3) * 0.12;
    return { time: new Date(Date.UTC(2026, 0, 1, 9, i * 5)).toISOString(), open: close - 0.08, high: close + 0.25, low: close - 0.2, close, volume: 5000 + i * 20 };
  });
  const result = scoreInstrument({ symbol: 'TEST', candles });
  assert.equal(result.side, 'LONG');
  assert.ok(result.score >= 80);
  assert.equal(result.executable, true);
  assert.ok(result.stopLossReference < result.entryReference);
  assert.ok(result.targetReference > result.entryReference);
});


test('strategy switches independently affect scoring and require at least three enabled inputs for automation', () => {
  const candles = Array.from({ length: 80 }, (_, i) => {
    const close = 100 + i * 0.35 + Math.sin(i / 3) * 0.12;
    return { time: new Date(Date.UTC(2026, 0, 1, 9, i * 5)).toISOString(), open: close - 0.08, high: close + 0.25, low: close - 0.2, close, volume: 5000 + i * 20 };
  });
  const oneStrategy = scoreInstrument({ symbol: 'TEST', candles }, { EMA: true, VWAP: false, RSI: false, MACD: false, ADX: false });
  assert.equal(oneStrategy.enabledStrategies.length, 1);
  assert.equal(oneStrategy.executable, false);
  assert.equal(oneStrategy.label, 'NEED 3 ACTIVE STRATEGIES');
  const disabledAll = scoreInstrument({ symbol: 'TEST', candles }, { EMA: false, VWAP: false, RSI: false, MACD: false, ADX: false });
  assert.equal(disabledAll.label, 'ALL STRATEGIES DISABLED');
  assert.equal(disabledAll.executable, false);
});


test('includes relative volume in scored strategy output', () => {
  const candles = Array.from({ length: 80 }, (_, i) => {
    const close = 100 + i * 0.35 + Math.sin(i / 3) * 0.12;
    return { time: new Date(Date.UTC(2026, 0, 1, 9, i * 5)).toISOString(), open: close - 0.08, high: close + 0.25, low: close - 0.2, close, volume: 5000 + i * 20 };
  });
  const result = scoreInstrument({ symbol: 'TEST', candles });
  assert.ok(result.volumeRatio > 0);
});


test('uses the configured minimum signal score instead of a hard-coded 80', () => {
  const candles = Array.from({ length: 80 }, (_, i) => {
    const close = 100 + i * 0.35 + Math.sin(i / 3) * 0.12;
    return { time: new Date(Date.UTC(2026, 0, 1, 9, i * 5)).toISOString(), open: close - 0.08, high: close + 0.25, low: close - 0.2, close, volume: 5000 + i * 20 };
  });
  const result = scoreInstrument({ symbol: 'TEST', candles }, undefined, 50);
  assert.ok(result.score >= 50);
  assert.equal(result.executable, true);
  const stricter = scoreInstrument({ symbol: 'TEST', candles }, undefined, 100);
  assert.equal(stricter.executable, stricter.score >= 100);
});

test('calculates relative volume against the 20 completed bars before the latest bar', () => {
  const candles = Array.from({ length: 80 }, (_, i) => {
    const close = 100 + i * 0.1;
    return { time: new Date(Date.UTC(2026, 0, 1, 9, i * 5)).toISOString(), open: close, high: close + 0.2, low: close - 0.2, close, volume: i === 79 ? 2000 : 1000 };
  });
  const result = scoreInstrument({ symbol: 'VOLUME', candles }, undefined, 50);
  assert.equal(result.volumeRatio, 2);
});
