import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreInstrument } from '../src/strategy.js';

test('does not create a signal from insufficient candles', () => {
  const result = scoreInstrument({ symbol: 'TEST', candles: [] });
  assert.equal(result.side, 'NEUTRAL');
  assert.equal(result.executable, false);
  assert.equal(result.label, 'INSUFFICIENT DATA');
});
