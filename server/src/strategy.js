import { calculateIndicators } from './indicators.js';

// Transparent rule-based ranking scaffold, not a predictive model or probability estimate.
export function scoreInstrument(instrument) {
  const candles = instrument.candles || [];
  const indicators = calculateIndicators(candles);
  const price = indicators.price;
  const votes = { LONG: 0, SHORT: 0 };
  const reasons = { LONG: [], SHORT: [] };
  const add = (side, points, reason) => { votes[side] += points; reasons[side].push(reason); };

  if (indicators.ema[20] != null && indicators.ema[50] != null) {
    if (indicators.ema[20] > indicators.ema[50] && price > indicators.ema[20]) add('LONG', 25, 'Price above rising EMA 20/50 structure');
    if (indicators.ema[20] < indicators.ema[50] && price < indicators.ema[20]) add('SHORT', 25, 'Price below falling EMA 20/50 structure');
  }
  if (indicators.vwap != null) {
    if (price > indicators.vwap) add('LONG', 20, 'Price above session VWAP');
    if (price < indicators.vwap) add('SHORT', 20, 'Price below session VWAP');
  }
  if (indicators.rsi14 != null) {
    if (indicators.rsi14 >= 52 && indicators.rsi14 <= 68) add('LONG', 20, 'RSI supports bullish momentum without an extreme reading');
    if (indicators.rsi14 <= 48 && indicators.rsi14 >= 32) add('SHORT', 20, 'RSI supports bearish momentum without an extreme reading');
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
  const atr = indicators.atr14 || price * 0.005;
  const entry = price;
  const stopLoss = side === 'LONG' ? entry - atr * 1.2 : entry + atr * 1.2;
  const target = side === 'LONG' ? entry + atr * 2.0 : entry - atr * 2.0;
  return {
    symbol: instrument.symbol, sector: instrument.sector, side, score,
    label: score >= 80 ? 'STRONG SETUP' : score >= 65 ? 'WATCH' : 'NO TRADE',
    entryReference: Number(entry.toFixed(2)),
    stopLossReference: Number(stopLoss.toFixed(2)),
    targetReference: Number(target.toFixed(2)),
    riskReward: Number((2 / 1.2).toFixed(2)),
    reasons: side === 'NEUTRAL' ? [] : reasons[side],
    indicators: { rsi14: indicators.rsi14, adx14: indicators.adx14, vwap: indicators.vwap },
    disclaimer: 'Rule-based technical ranking only. Not a probability, prediction, or executable instruction. Confirm live data, liquidity, market regime and candle close.'
  };
}
