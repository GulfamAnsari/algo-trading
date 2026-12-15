import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateCandles, evaluateTechnicalSetup, TECHNICAL_ENGINE_VERSION } from '../src/technicalEngine.js';

function sessionCandles(days = 14) {
  const rows = [];
  for (let day = 1; day <= days; day++) {
    const date = new Date(Date.UTC(2026, 0, day));
    const dateKey = date.toISOString().slice(0, 10);
    for (let i = 0; i < 75; i++) {
      const minute = 9 * 60 + 15 + i * 5;
      const time = new Date(Date.parse(dateKey + 'T00:00:00Z') + (minute - 330) * 60000).toISOString();
      const close = 100 + day * 2 + i * 0.08 + Math.sin(i / 4) * 0.04;
      rows.push({ time, open: close - 0.03, high: close + 0.12, low: close - 0.1, close, volume: 1000 + i * 3 });
    }
  }
  return rows;
}

test('aggregates only complete 15-minute and 1-hour exchange-session bars', () => {
  const candles = sessionCandles(2);
  const fifteen = aggregateCandles(candles, 15);
  const hourly = aggregateCandles(candles, 60);
  assert.equal(fifteen.length, 50);
  assert.equal(hourly.length, 12);
  assert.equal(hourly[0].sourceBars, 12);
  assert.ok(hourly.every(c => c.completed));
});

test('technical engine returns explainable multi-timeframe diagnostics and bounded scores', () => {
  const candles5m = sessionCandles(14);
  const candles15m = aggregateCandles(candles5m, 15);
  const candles1h = aggregateCandles(candles5m, 60);
  const result = evaluateTechnicalSetup({
    instrument: { symbol: 'TEST', sector: 'IT' }, candles5m, candles15m, candles1h,
    marketRegime: { status: 'AVAILABLE', regime: 'BULLISH' },
    marketReferenceCloses: candles5m.slice(-13).map(c => ({ time: c.time, close: c.close - 0.2 })),
    minScore: 80
  });
  assert.equal(result.technicalAnalysis.engineVersion, TECHNICAL_ENGINE_VERSION);
  assert.equal(result.timeframeReady, true);
  assert.ok(result.score >= 0 && result.score <= 100);
  assert.ok(result.entryQualityScore >= 0 && result.entryQualityScore <= 100);
  assert.ok(result.technicalAnalysis.timeframes['5m'].trend);
  assert.ok(result.technicalAnalysis.timeframes['15m'].trend);
  assert.ok(result.technicalAnalysis.timeframes['1h'].trend);
  assert.ok(result.technicalAnalysis.metrics.atr14 > 0);
  assert.ok(result.technicalAnalysis.metrics.historicalVolatility20 > 0);
  assert.ok(result.technicalAnalysis.metrics.williamsR14 != null);
  assert.ok(result.technicalAnalysis.metrics.momentum10 != null);
  assert.ok(result.technicalAnalysis.metrics.ichimoku);
  assert.ok(result.technicalAnalysis.coreGates);
  assert.equal(typeof result.technicalAnalysis.coreGatesPassed, 'boolean');
  for (const timeframe of ['5m', '15m', '1h']) {
    const snapshot = result.technicalAnalysis.timeframes[timeframe];
    assert.ok(snapshot.ema9 != null && snapshot.ema20 != null && snapshot.ema50 != null);
    assert.ok(snapshot.supertrend?.direction === 'BULLISH' || snapshot.supertrend?.direction === 'BEARISH');
    assert.ok(snapshot.plusDI14 != null && snapshot.minusDI14 != null);
    assert.ok(snapshot.emaBullishRatio >= 0 && snapshot.emaBullishRatio <= 1);
    assert.ok(snapshot.emaBearishRatio >= 0 && snapshot.emaBearishRatio <= 1);
  }
  const trendCategory = result.technicalAnalysis.categories.find(item => item.name === 'Trend structure');
  assert.ok(trendCategory);
  assert.ok(trendCategory.long <= 20 && trendCategory.short <= 20);

  assert.ok(Array.isArray(result.technicalAnalysis.categories));
});

test('fails closed when higher timeframe history is unavailable', () => {
  const candles5m = sessionCandles(5);
  const result = evaluateTechnicalSetup({ candles5m, candles15m: [], candles1h: [], minScore: 80 });
  assert.equal(result.executable, false);
  assert.equal(result.timeframeReady, false);
  assert.match(result.label, /INSUFFICIENT/);
});
