import { calculateIndicators } from './indicators.js';

// Deterministic technical ranking scaffold. This is not a predictive model.
export const STRATEGY_KEYS = Object.freeze(['EMA', 'VWAP', 'RSI', 'MACD', 'ADX']);
export const DEFAULT_STRATEGY_SETTINGS = Object.freeze({ EMA: true, VWAP: true, RSI: true, MACD: true, ADX: true });

export function normalizeStrategySettings(value = {}) {
  return Object.fromEntries(STRATEGY_KEYS.map(key => [key, typeof value[key] === 'boolean' ? value[key] : DEFAULT_STRATEGY_SETTINGS[key]]));
}

export function scoreInstrument(instrument = {}, strategySettings = DEFAULT_STRATEGY_SETTINGS, minSignalScore = 80) {
  const enabled = normalizeStrategySettings(strategySettings);
  const enabledCount = STRATEGY_KEYS.filter(key => enabled[key]).length;
  if (!enabledCount) return { symbol: instrument.symbol || 'UNKNOWN', side: 'NEUTRAL', score: 0, label: 'ALL STRATEGIES DISABLED', reasons: [], indicators: null, executable: false, enabledStrategies: [] };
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

  if (enabled.EMA && indicators.ema[20] != null && indicators.ema[50] != null) {
    if (indicators.ema[20] > indicators.ema[50] && price > indicators.ema[20]) add('LONG', 25, 'Price above EMA 20/50 structure');
    if (indicators.ema[20] < indicators.ema[50] && price < indicators.ema[20]) add('SHORT', 25, 'Price below EMA 20/50 structure');
  }
  if (enabled.VWAP && indicators.vwap != null) {
    if (price > indicators.vwap) add('LONG', 20, 'Price above VWAP');
    if (price < indicators.vwap) add('SHORT', 20, 'Price below VWAP');
  }
  if (enabled.RSI && indicators.rsi14 != null) {
    if (indicators.rsi14 >= 52 && indicators.rsi14 <= 68) add('LONG', 20, 'RSI bullish momentum');
    if (indicators.rsi14 <= 48 && indicators.rsi14 >= 32) add('SHORT', 20, 'RSI bearish momentum');
  }
  if (enabled.MACD && indicators.macd.histogram != null) {
    if (indicators.macd.histogram > 0) add('LONG', 20, 'MACD histogram positive');
    if (indicators.macd.histogram < 0) add('SHORT', 20, 'MACD histogram negative');
  }
  if (enabled.ADX && indicators.adx14 != null && indicators.adx14 >= 20) {
    if (indicators.plusDI14 > indicators.minusDI14) add('LONG', 15, 'ADX trend strength with +DI leading');
    if (indicators.minusDI14 > indicators.plusDI14) add('SHORT', 15, 'ADX trend strength with -DI leading');
  }

  const side = votes.LONG === votes.SHORT ? 'NEUTRAL' : votes.LONG > votes.SHORT ? 'LONG' : 'SHORT';
  const weights = { EMA: 25, VWAP: 20, RSI: 20, MACD: 20, ADX: 15 };
  const maxActivePoints = STRATEGY_KEYS.reduce((sum, key) => sum + (enabled[key] ? weights[key] : 0), 0);
  const rawScore = side === 'NEUTRAL' ? Math.max(votes.LONG, votes.SHORT) : votes[side];
  const score = Math.round(rawScore / maxActivePoints * 100);
  const atr = Number(indicators.atr14);
  if (!Number.isFinite(atr) || atr <= 0) {
    return { symbol: instrument.symbol, side: 'NEUTRAL', score: 0, label: 'INVALID VOLATILITY DATA', reasons: [], indicators: null, executable: false };
  }
  const entry = price;
  const stopLoss = side === 'LONG' ? entry - atr * 1.2 : entry + atr * 1.2;
  const target = side === 'LONG' ? entry + atr * 2 : entry - atr * 2;
  return {
    symbol: instrument.symbol, sector: instrument.sector, side, score,
    label: enabledCount < 3 ? 'NEED 3 ACTIVE STRATEGIES' : score >= Number(minSignalScore) ? 'STRONG SETUP' : score >= 65 ? 'WATCH' : 'NO TRADE',
    entryReference: Number(entry.toFixed(2)),
    stopLossReference: Number(stopLoss.toFixed(2)),
    targetReference: Number(target.toFixed(2)),
    riskReward: Number((2 / 1.2).toFixed(2)),
    reasons: side === 'NEUTRAL' ? [] : reasons[side],
    indicators: { rsi14: indicators.rsi14, adx14: indicators.adx14, vwap: indicators.vwap, ema: indicators.ema, macd: indicators.macd, plusDI14: indicators.plusDI14, minusDI14: indicators.minusDI14 },
    // Compare the latest completed bar with the 20 bars before it; including the
    // current bar in its own average suppresses the ratio and hides real activity.
    volumeRatio: (() => {
      const previousVolumes = candles.slice(-21, -1).map(candle => Number(candle.volume));
      const average = previousVolumes.length === 20 && previousVolumes.every(Number.isFinite) ? previousVolumes.reduce((total, value) => total + value, 0) / 20 : 0;
      return average > 0 ? Number((Number(candles.at(-1)?.volume) / average).toFixed(2)) : null;
    })(),
    executable: enabledCount >= 3 && side !== 'NEUTRAL' && score >= Number(minSignalScore),
    enabledStrategies: STRATEGY_KEYS.filter(key => enabled[key]),
    disclaimer: 'Rule-based technical ranking only. A score is not a probability or executable instruction. Validate live quote, candle close, liquidity, market regime and risk limits.'
  };
}
