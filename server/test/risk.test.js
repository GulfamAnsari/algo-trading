import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePaperOrder } from '../src/risk.js';

test('applies safe defaults and calculates quantity for valid paper order', () => {
  const result = validatePaperOrder({ symbol: 'RELIANCE', side: 'BUY', entry: 100, stopLoss: 98, target: 104 }, {}, [], []);
  assert.equal(result.valid, true);
  assert.equal(result.quantity, 187);
  assert.equal(result.riskBudget, 375);
});

test('rejects invalid directional levels and missing symbol', () => {
  const result = validatePaperOrder({ side: 'BUY', entry: 100, stopLoss: 102, target: 104 }, {}, [], []);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes('Symbol')));
  assert.ok(result.errors.some(error => error.includes('stop-loss')));
});

test('enforces max concurrent positions', () => {
  const result = validatePaperOrder({ symbol: 'ABC', side: 'BUY', entry: 100, stopLoss: 98, target: 104 }, {}, [], [{ status: 'OPEN' }, { status: 'OPEN' }]);
  assert.ok(result.errors.some(error => error.includes('Maximum concurrent')));
});
