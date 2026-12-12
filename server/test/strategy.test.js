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
