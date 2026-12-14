import { calculateIndicators } from './indicators.js';
export function evaluateMarketRegime(candles) {
  if (!Array.isArray(candles) || candles.length < 50) throw new Error('NIFTY 50 needs at least 50 completed, validated 5-minute candles.');
  const indicators = calculateIndicators(candles);
  const price = Number(indicators.price), ema20 = Number(indicators.ema?.[20]), ema50 = Number(indicators.ema?.[50]);
  const vwap = Number(indicators.vwap), rsi = Number(indicators.rsi14), macd = Number(indicators.macd?.histogram);
  if (![price, ema20, ema50, vwap, rsi, macd].every(Number.isFinite)) throw new Error('NIFTY 50 indicators are incomplete; market regime cannot be evaluated.');
  const bullish = (price > ema20 ? 20 : 0) + (ema20 > ema50 ? 30 : 0) + (price > vwap ? 20 : 0) + (rsi >= 52 ? 15 : 0) + (macd > 0 ? 15 : 0);
  const bearish = (price < ema20 ? 20 : 0) + (ema20 < ema50 ? 30 : 0) + (price < vwap ? 20 : 0) + (rsi <= 48 ? 15 : 0) + (macd < 0 ? 15 : 0);
  const regime = bullish >= 60 && bullish - bearish >= 15 ? 'BULLISH' : bearish >= 60 && bearish - bullish >= 15 ? 'BEARISH' : 'SIDEWAYS';
  return { status: 'AVAILABLE', index: 'NIFTY 50', regime, score: regime === 'BULLISH' ? bullish : regime === 'BEARISH' ? bearish : Math.max(bullish, bearish), bullishScore: bullish, bearishScore: bearish, price, indicators: { ema20, ema50, vwap, rsi14: rsi, macdHistogram: macd, adx14: indicators.adx14 }, candleCount: candles.length, lastCandleAt: candles.at(-1)?.time || null, timeframe: '5min' };
}
export function marketRegimeAllows(regime, side, stockScore, minScore) {
  if (!regime || regime.status !== 'AVAILABLE') return false;
  if (regime.regime === 'BULLISH') return side === 'LONG';
  if (regime.regime === 'BEARISH') return side === 'SHORT';
  return stockScore >= Math.max(90, Number(minScore) + 10);
}
