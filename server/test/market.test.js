import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeKotakQuote, extractKotakQuoteRows, getConfiguredInstruments } from '../src/market.js';
import { chunkKotakQuoteInstruments } from '../src/kotakNeo.js';

test('rejects Kotak quote with invalid 1900 source timestamp', () => {
  const quote = normalizeKotakQuote({ ltp: 100, ohlc: { open: 99, high: 101, low: 98, close: 99 }, lstup_time: 'Mon Jan 01 1900 00:00:00 GMT+0000' });
  assert.equal(quote.valid, true);
  assert.equal(quote.fresh, false);
  assert.equal(quote.tradableForSignals, false);
  assert.equal(quote.sourceTimestamp, null);
});

test('accepts fresh timestamped and internally consistent quote', () => {
  const receivedAt = '2026-12-13T10:00:10.000Z';
  const quote = normalizeKotakQuote({ ltp: 100, ohlc: { open: 99, high: 101, low: 98, close: 99 }, lstup_time: '2026-12-13T10:00:00.000Z' }, receivedAt);
  assert.equal(quote.tradableForSignals, true);
});

test('extracts quote rows from supported Kotak response envelopes', () => {
  const row = { ltp: 100 };
  assert.deepEqual(extractKotakQuoteRows({ data: [row] }), [row]);
  assert.deepEqual(extractKotakQuoteRows({ data: { scrip1: row } }), [row]);
});

test('validates configured Neo symbols and rejects duplicates', () => {
  const previous = process.env.KOTAK_NEO_INSTRUMENTS;
  process.env.KOTAK_NEO_INSTRUMENTS = JSON.stringify([{ symbol: 'RELIANCE', neoSymbol: 'nse_cm|12345', universes: ['NIFTY50', 'NIFTY100'] }]);
  assert.equal(getConfiguredInstruments()[0].symbol, 'RELIANCE');
  assert.deepEqual(getConfiguredInstruments()[0].universes, ['NIFTY50', 'NIFTY100']);
  process.env.KOTAK_NEO_INSTRUMENTS = JSON.stringify([{ symbol: 'A', neoSymbol: 'nse_cm|ABC' }, { symbol: 'A', neoSymbol: 'nse_cm|XYZ' }]);
  assert.throws(() => getConfiguredInstruments(), /Duplicate/);
  if (previous === undefined) delete process.env.KOTAK_NEO_INSTRUMENTS; else process.env.KOTAK_NEO_INSTRUMENTS = previous;
});

test('splits quote requests into batches of at most 25 instruments', () => {
  const instruments = Array.from({ length: 237 }, (_, index) => `nse_cm|${index + 1}`);
  const batches = chunkKotakQuoteInstruments(instruments);
  assert.deepEqual(batches.map(batch => batch.length), [25, 25, 25, 25, 25, 25, 25, 25, 25, 12]);
  assert.deepEqual(batches.flat(), instruments);
  assert.throws(() => chunkKotakQuoteInstruments(instruments, 26), /between 1 and 25/);
});

test('parses adjacent Kotak JSON quote envelopes without dropping quote rows', async () => {
  const { parseKotakJsonResponse } = await import('../src/kotakNeo.js');
  const parsed = parseKotakJsonResponse('{"data":[{"symbol":"A"}]}{"data":[{"symbol":"B"}]}');
  assert.deepEqual(parsed.data, [{ symbol: 'A' }, { symbol: 'B' }]);
  assert.equal(parsed.kotakResponseDocuments, 2);
});

test('rejects truncated or non-JSON trailing Kotak response content', async () => {
  const { parseKotakJsonResponse } = await import('../src/kotakNeo.js');
  assert.throws(() => parseKotakJsonResponse('{"data":[{"symbol":"A"}]}garbage'));
  assert.throws(() => parseKotakJsonResponse('{"data":'));
});
