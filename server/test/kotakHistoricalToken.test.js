import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidKotakHistoricalToken } from '../src/kotakNeo.js';

test('accepts Kotak numeric scrip-master tokens', () => {
  assert.equal(isValidKotakHistoricalToken('1333'), true);
});

test('accepts exact Kotak index names containing spaces', () => {
  assert.equal(isValidKotakHistoricalToken('Nifty 50'), true);
  assert.equal(isValidKotakHistoricalToken('Nifty Bank'), true);
});

test('rejects empty values and query delimiters', () => {
  assert.equal(isValidKotakHistoricalToken(''), false);
  assert.equal(isValidKotakHistoricalToken('Nifty 50&interval=1min'), false);
  assert.equal(isValidKotakHistoricalToken('nse_cm|Nifty 50'), false);
});
