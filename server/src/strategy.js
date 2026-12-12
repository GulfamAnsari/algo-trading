import { calculateIndicators } from './indicators.js';

// Deterministic technical ranking scaffold. This is not a predictive model.
export function scoreInstrument(instrument = {}) {
  const candles = Array.isArray(instrument.candles) ? instrument.candles : [];
  if (candles.length < 50) {
    return { symbol: instrument.symbol || 'UNKNOWN', side: 'NEUTRAL', score: 0, label: 'INSUFFICIENT DATA', reasons: [], indicators: null, executable: false, disclaimer: 'At least 50 validated historical candles are required. No fallback prices are used.' };
  }
  const indicators = calculateIndicators(candles);
  const price = Number(indicators.price);
  if (!Number.isFinite(price) || price <= 0) {
    return { symbol: instrument.symbol || 'UNKNOWN', side: 'NEUTRAL', score: 0, label: 'INVALID DATA', reasons: [], indicators: null, executable: false };
  }
  const votes = { LONG: 0, SHORT: 0 };
  const reasons = { LONG: [], SHORT: [] };
  const add = (side, points, reason) => { votes[side] += points; reasons[side].push(reason); };

  if (indicators.ema[20] != null && indicators.ema[50] != null) {
    if (indicators.ema[20] > indicators.ema[50] && price > indicators.ema[20]) add('LONG', 25, 'Price above EMA 20/50 structure');
    if (indicators.ema[20] < indicators.ema[50] && price < indicators.ema[20]) add('SHORT', 25, 'Price below EMA 20/50 structure');
  }
  if (indicators.vwap != null) {
    if (price > indicators.vwap) add('LONG', 20, 'Price above VWAP');
    if (price < indicators.vwap) add('SHORT', 20, 'Price below VWAP');
  }
  if (indicators.rsi14 != null) {
    if (indicators.rsi14 >= 52 && indicators.rsi14 <= 68) add('LONG', 20, 'RSI bullish momentum');
    if (indicators.rsi14 <= 48 && indicators.rsi14 >= 32) add('SHORT', 20, 'RSI bearish momentum');
  }
  if (indicators.macd.histogram != null) {
    if (indicators.macd.histogram > 0) add('LONG', 20, 'MACD histogram positive');
    if (indicators.macd.histogram < 0) add('SHORT', 20, 'MACD histogram negative');
  }
  if (indicators.adx14 != null && indicators.adx14 >= 20) {
    if (indicators.plusDI14 > indicators.minusDI14) add('LONG', 15, 'ADX trend strength with +DI leading');
    if (indicators.minusDI14 > indicators.plusDI14) add('SHORT', 15, 'ADX trend strength with -DI leading');
  }

  const side = votes.LONG === votes.SHORT ? 'NEUTRAL' : votes.LONG > votes.SHORT ? 'LONG' : 'SHORT';
  const score = side === 'NEUTRAL' ? Math.max(votes.LONG, votes.SHORT) : votes[side];
  const atr = Number(indicators.atr14);
  if (!Number.isFinite(atr) || atr <= 0) {
    return { symbol: instrument.symbol, side: 'NEUTRAL', score: 0, label: 'INVALID VOLATILITY DATA', reasons: [], indicators: null, executable: false };
  }
  const entry = price;
  const stopLoss = side === 'LONG' ? entry - atr * 1.2 : entry + atr * 1.2;
  const target = side === 'LONG' ? entry + atr * 2 : entry - atr * 2;
  return {
    symbol: instrument.symbol, sector: instrument.sector, side, score,
    label: score >= 80 ? 'STRONG SETUP' : score >= 65 ? 'WATCH' : 'NO TRADE',
    entryReference: Number(entry.toFixed(2)),
    stopLossReference: Number(stopLoss.toFixed(2)),
    targetReference: Number(target.toFixed(2)),
    riskReward: Number((2 / 1.2).toFixed(2)),
    reasons: side === 'NEUTRAL' ? [] : reasons[side],
    indicators: { rsi14: indicators.rsi14, adx14: indicators.adx14, vwap: indicators.vwap },
    executable: side !== 'NEUTRAL' && score >= 80,
    disclaimer: 'Rule-based technical ranking only. A score is not a probability or executable instruction. Validate live quote, candle close, liquidity, market regime and risk limits.'
  };
}
