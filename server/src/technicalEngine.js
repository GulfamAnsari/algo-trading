import { calculateIndicators, rsi as calculateRsi, ema as calculateEma, sma as calculateSma } from './indicators.js';

export const TECHNICAL_ENGINE_VERSION = '2.2.0';
export const TECHNICAL_TIMEFRAMES = Object.freeze(['5m', '15m', '1h']);
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const last = values => values.length ? values.at(-1) : null;
const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const numberOrNull = value => finite(value) ? Number(value) : null;

function epochOf(value) {
  if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value ?? ''))) {
    const n = Number(value);
    const date = new Date(n < 1e11 ? n * 1000 : n);
    return Number.isFinite(date.getTime()) ? date.getTime() : null;
  }
  const raw = String(value ?? '').trim();
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(raw) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)
    ? raw.replace(' ', 'T') + '+05:30' : raw;
  const valueMs = Date.parse(normalized);
  return Number.isFinite(valueMs) ? valueMs : null;
}
function istParts(value) {
  const epoch = epochOf(value);
  if (epoch === null) return null;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(epoch));
  const data = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return { day: data.year + '-' + data.month + '-' + data.day, minute: Number(data.hour) * 60 + Number(data.minute) };
}

// Aggregates only complete exchange-session bars. NSE's session begins at 09:15 IST.
export function aggregateCandles(candles, targetMinutes) {
  if (!Array.isArray(candles) || ![15, 60].includes(Number(targetMinutes))) return [];
  const target = Number(targetMinutes), expected = target / 5, groups = new Map();
  for (const candle of candles) {
    const parts = istParts(candle.time);
    if (!parts) continue;
    const sessionOffset = parts.minute - 555;
    if (sessionOffset < 0 || sessionOffset >= 375) continue;
    const bucket = Math.floor(sessionOffset / target);
    const key = parts.day + ':' + bucket;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(candle);
  }
  const output = [];
  for (const rows of groups.values()) {
    rows.sort((a, b) => epochOf(a.time) - epochOf(b.time));
    if (rows.length !== expected) continue;
    const first = rows[0], final = rows.at(-1);
    output.push({
      time: first.time, open: Number(first.open),
      high: Math.max(...rows.map(row => Number(row.high))),
      low: Math.min(...rows.map(row => Number(row.low))),
      close: Number(final.close),
      volume: rows.reduce((total, row) => total + Number(row.volume || 0), 0),
      completed: true, sourceBars: rows.length
    });
  }
  return output.sort((a, b) => epochOf(a.time) - epochOf(b.time));
}

function rollingTrueRange(candles) {
  return candles.map((candle, index) => {
    const previous = candles[index - 1]?.close;
    return index === 0 ? candle.high - candle.low : Math.max(candle.high - candle.low, Math.abs(candle.high - previous), Math.abs(candle.low - previous));
  });
}
function stochasticRsi(closes, period = 14, smooth = 3) {
  const values = calculateRsi(closes, period);
  const raw = values.map((value, index) => {
    if (value == null || index < period * 2 - 1) return null;
    const slice = values.slice(index - period + 1, index + 1).filter(Number.isFinite);
    if (slice.length !== period) return null;
    const low = Math.min(...slice), high = Math.max(...slice);
    return high === low ? 50 : (value - low) / (high - low) * 100;
  });
  const k = raw.map((value, index) => {
    if (index < smooth - 1) return null;
    const slice = raw.slice(index - smooth + 1, index + 1);
    return slice.every(Number.isFinite) ? mean(slice) : null;
  });
  const d = k.map((value, index) => {
    if (index < smooth - 1) return null;
    const slice = k.slice(index - smooth + 1, index + 1);
    return slice.every(Number.isFinite) ? mean(slice) : null;
  });
  return { k: last(k), d: last(d) };
}
function supertrend(candles, period = 10, multiplier = 3) {
  if (candles.length < period + 2) return { value: null, direction: 'UNAVAILABLE' };
  const tr = rollingTrueRange(candles);
  const atr = calculateEma(tr, period);
  let upper = null, lower = null, direction = 1, value = null;
  for (let i = 0; i < candles.length; i++) {
    if (atr[i] == null) continue;
    const mid = (candles[i].high + candles[i].low) / 2;
    const basicUpper = mid + multiplier * atr[i], basicLower = mid - multiplier * atr[i];
    upper = upper == null || basicUpper < upper || candles[i - 1]?.close > upper ? basicUpper : upper;
    lower = lower == null || basicLower > lower || candles[i - 1]?.close < lower ? basicLower : lower;
    if (candles[i].close > upper) direction = 1;
    else if (candles[i].close < lower) direction = -1;
    value = direction === 1 ? lower : upper;
  }
  return { value, direction: direction === 1 ? 'BULLISH' : 'BEARISH' };
}
function pivotPoints(values, left = 2, right = 2, kind = 'low') {
  const points = [];
  for (let i = left; i < values.length - right; i++) {
    const value = values[i];
    const before = values.slice(i - left, i), after = values.slice(i + 1, i + right + 1);
    const isPivot = kind === 'low' ? before.every(x => value <= x) && after.every(x => value <= x) : before.every(x => value >= x) && after.every(x => value >= x);
    if (isPivot) points.push(i);
  }
  return points;
}
function detectDivergence(candles, rsiValues) {
  const lows = pivotPoints(candles.map(c => c.low), 2, 2, 'low').filter(i => rsiValues[i] != null);
  const highs = pivotPoints(candles.map(c => c.high), 2, 2, 'high').filter(i => rsiValues[i] != null);
  const lowPair = lows.slice(-2), highPair = highs.slice(-2);
  const bullish = lowPair.length === 2 && candles[lowPair[1]].low < candles[lowPair[0]].low && rsiValues[lowPair[1]] > rsiValues[lowPair[0]];
  const bearish = highPair.length === 2 && candles[highPair[1]].high > candles[highPair[0]].high && rsiValues[highPair[1]] < rsiValues[highPair[0]];
  return bullish ? 'BULLISH' : bearish ? 'BEARISH' : 'NONE';
}
function vwapSeries(candles) {
  let session = null, pv = 0, volume = 0;
  return candles.map(candle => {
    const parts = istParts(candle.time), key = parts?.day || String(candle.time).slice(0, 10);
    if (key !== session) { session = key; pv = 0; volume = 0; }
    const typical = (candle.high + candle.low + candle.close) / 3;
    pv += typical * candle.volume; volume += candle.volume;
    return volume > 0 ? pv / volume : null;
  });
}
function previousDayLevels(candles) {
  const day = istParts(candles.at(-1)?.time)?.day;
  const sessions = new Map();
  for (const candle of candles) {
    const key = istParts(candle.time)?.day;
    if (!key) continue;
    if (!sessions.has(key)) sessions.set(key, { high: -Infinity, low: Infinity });
    const row = sessions.get(key);
    row.high = Math.max(row.high, candle.high);
    row.low = Math.min(row.low, candle.low);
  }
  const priorDays = [...sessions.keys()].filter(key => key < day).sort();
  const prior = priorDays.at(-1) ? sessions.get(priorDays.at(-1)) : null;
  return prior ? { high: prior.high, low: prior.low, date: priorDays.at(-1) } : { high: null, low: null, date: null };
}
function candlePattern(current, previous) {
  if (!current || !previous) return 'NONE';
  const body = Math.abs(current.close - current.open), range = Math.max(current.high - current.low, 1e-9);
  const upperWick = current.high - Math.max(current.open, current.close);
  const lowerWick = Math.min(current.open, current.close) - current.low;
  const bullishEngulfing = current.close > current.open && previous.close < previous.open && current.open <= previous.close && current.close >= previous.open;
  const bearishEngulfing = current.close < current.open && previous.close > previous.open && current.open >= previous.close && current.close <= previous.open;
  if (bullishEngulfing) return 'BULLISH_ENGULFING';
  if (bearishEngulfing) return 'BEARISH_ENGULFING';
  if (lowerWick >= body * 2 && upperWick <= body && body / range <= 0.4) return 'HAMMER';
  if (upperWick >= body * 2 && lowerWick <= body && body / range <= 0.4) return 'SHOOTING_STAR';
  if (current.high < previous.high && current.low > previous.low) return 'INSIDE_BAR';
  return 'NONE';
}
function supportResistance(candles) {
  const window = candles.slice(-100);
  const highs = pivotPoints(window.map(c => c.high), 2, 2, 'high');
  const lows = pivotPoints(window.map(c => c.low), 2, 2, 'low');
  return {
    resistance: highs.length ? window[highs.at(-1)].high : null,
    support: lows.length ? window[lows.at(-1)].low : null
  };
}
function openingRange(candles) {
  const lastCandle = candles.at(-1);
  if (!lastCandle) return { status: 'UNAVAILABLE', high: null, low: null, breakout: 'NONE' };
  const day = istParts(lastCandle.time)?.day;
  const session = candles.filter(c => istParts(c.time)?.day === day);
  if (session.length < 3) return { status: 'WARMING_UP', high: null, low: null, breakout: 'NONE' };
  const first = session.slice(0, 3);
  const high = Math.max(...first.map(c => c.high)), low = Math.min(...first.map(c => c.low));
  const close = lastCandle.close;
  return { status: 'AVAILABLE', high, low, breakout: close > high ? 'BULLISH' : close < low ? 'BEARISH' : 'NONE' };
}
function timeframeSnapshot(candles) {
  if (!Array.isArray(candles) || candles.length < 50) return { status: 'INSUFFICIENT_DATA', candleCount: candles?.length || 0, trend: 'UNAVAILABLE', emaAlignment: 'UNAVAILABLE', supertrend: { value: null, direction: 'UNAVAILABLE' }, directionalIndex: 'UNAVAILABLE' };
  const indicators = calculateIndicators(candles);
  const ema = indicators.ema || {};
  const close = Number(indicators.price);
  const e9 = ema[9], e20 = ema[20], e50 = ema[50];
  const trend = [e9, e20, e50, close].every(finite) ? close > e9 && e9 > e20 && e20 > e50 ? 'BULLISH' : close < e9 && e9 < e20 && e20 < e50 ? 'BEARISH' : 'MIXED' : 'UNAVAILABLE';
  const bullishChecks = [close > e9, e9 > e20, e20 > e50, ...(finite(ema[100]) ? [e50 > ema[100]] : []), ...(finite(ema[200]) && finite(ema[100]) ? [ema[100] > ema[200]] : [])];
  const bearishChecks = [close < e9, e9 < e20, e20 < e50, ...(finite(ema[100]) ? [e50 < ema[100]] : []), ...(finite(ema[200]) && finite(ema[100]) ? [ema[100] < ema[200]] : [])];
  const emaBullishRatio = bullishChecks.filter(Boolean).length / bullishChecks.length;
  const emaBearishRatio = bearishChecks.filter(Boolean).length / bearishChecks.length;
  const st = supertrend(candles);
  const plusDI = numberOrNull(indicators.plusDI14), minusDI = numberOrNull(indicators.minusDI14), adx = numberOrNull(indicators.adx14);
  const directionalIndex = plusDI == null || minusDI == null ? 'UNAVAILABLE' : plusDI > minusDI ? 'BULLISH' : minusDI > plusDI ? 'BEARISH' : 'NEUTRAL';
  return {
    status: 'AVAILABLE', candleCount: candles.length, trend, price: close,
    ema9: e9 ?? null, ema20: e20 ?? null, ema50: e50 ?? null, ema100: ema[100] ?? null, ema200: ema[200] ?? null,
    emaAlignment: trend, emaAvailablePeriods: [9, 20, 50, 100, 200].filter(period => finite(ema[period])),
    emaBullishRatio, emaBearishRatio, rsi14: indicators.rsi14,
    macdHistogram: indicators.macd?.histogram, adx14: adx, plusDI14: plusDI, minusDI14: minusDI,
    directionalIndex, supertrend: st,
    trendComponents: { emaBullishRatio, emaBearishRatio, supertrend: st.direction, directionalIndex, adxStrength: adx == null ? 'UNAVAILABLE' : adx >= 20 ? 'TRENDING' : 'WEAK' }
  };
}

export function evaluateTechnicalSetup({ instrument = {}, candles5m = [], candles15m = [], candles1h = [], marketRegime = null, marketReferenceCloses = [], minScore = 80, minRelativeVolume = 0.8 } = {}) {
  const symbol = instrument.symbol || 'UNKNOWN';
  if (!Array.isArray(candles5m) || candles5m.length < 200) {
    return { symbol, side: 'NEUTRAL', score: 0, entryQualityScore: 0, executable: false, label: 'INSUFFICIENT 5M HISTORY', timeframeReady: false, reasons: [], rejectionReasons: ['At least 200 completed 5-minute candles are required for stable long-period EMA warm-up.'], technicalAnalysis: null };
  }
  const base = calculateIndicators(candles5m);
  const closes = candles5m.map(c => Number(c.close)), volumes = candles5m.map(c => Number(c.volume));
  const rsiValues = calculateRsi(closes, 14), vwapValues = vwapSeries(candles5m);
  const current = candles5m.at(-1), previous = candles5m.at(-2);
  const atr = numberOrNull(base.atr14), price = Number(current.close);
  const atrPct = atr && price ? atr / price * 100 : null;
  const stoch = stochasticRsi(closes), trend5 = timeframeSnapshot(candles5m), trend15 = timeframeSnapshot(candles15m), trend1h = timeframeSnapshot(candles1h);
  const st = supertrend(candles5m);
  const vwap = last(vwapValues), vwapPrevious = vwapValues.length >= 4 ? vwapValues.at(-4) : null;
  const vwapSlopePct = vwap && vwapPrevious ? (vwap - vwapPrevious) / vwapPrevious * 100 : null;
  const vwapDistanceAtr = vwap && atr ? (price - vwap) / atr : null;
  const priorVolumes = volumes.slice(-21, -1);
  const volumeAverage = priorVolumes.length === 20 ? mean(priorVolumes) : null;
  const relativeVolume = volumeAverage > 0 ? volumes.at(-1) / volumeAverage : null;
  const recentVolumeAverage = mean(volumes.slice(-3));
  const volumeExpansion = volumeAverage > 0 ? recentVolumeAverage / volumeAverage : null;
  const mfi = numberOrNull(base.mfi14), obv = base.obvSeries || [];
  const obvSlope = obv.length >= 6 ? obv.at(-1) - obv.at(-6) : null;
  const roc10 = closes.length > 10 ? (price / closes.at(-11) - 1) * 100 : null;
  const bb = base.bollinger || {};
  const priorChannelHigh = candles5m.length >= 21 ? Math.max(...candles5m.slice(-21, -1).map(c => c.high)) : null;
  const priorChannelLow = candles5m.length >= 21 ? Math.min(...candles5m.slice(-21, -1).map(c => c.low)) : null;
  const bbBandwidthPct = finite(bb.upper) && finite(bb.lower) && price ? (bb.upper - bb.lower) / price * 100 : null;
  const divergence = detectDivergence(candles5m, rsiValues);
  const orb = openingRange(candles5m);
  const previousDay = previousDayLevels(candles5m);
  const levels = supportResistance(candles5m);
  const latestPattern = candlePattern(current, previous);
  const recent = candles5m.slice(-4);
  const higherHighs = recent.length === 4 && recent[3].high > recent[2].high && recent[2].high > recent[1].high;
  const higherLows = recent.length === 4 && recent[3].low > recent[2].low && recent[2].low > recent[1].low;
  const lowerHighs = recent.length === 4 && recent[3].high < recent[2].high && recent[2].high < recent[1].high;
  const lowerLows = recent.length === 4 && recent[3].low < recent[2].low && recent[2].low < recent[1].low;
  const candleRange = current.high - current.low;
  const closeLocation = candleRange > 0 ? (current.close - current.low) / candleRange : 0.5;
  const bodyRatio = candleRange > 0 ? Math.abs(current.close - current.open) / candleRange : 0;
  const priceAction = { higherHighs, higherLows, lowerHighs, lowerLows, closeLocation, bodyRatio };
  const reference = Array.isArray(marketReferenceCloses) ? marketReferenceCloses.filter(x => finite(x.close)) : [];
  const referenceByTime = new Map(reference.map(item => [String(item.time), Number(item.close)]));
  const aligned = candles5m.slice(-13).filter(candle => referenceByTime.has(String(candle.time)));
  const relativeStrengthPct = aligned.length >= 2
    ? ((Number(aligned.at(-1).close) / Number(aligned[0].close) - 1) - (referenceByTime.get(String(aligned.at(-1).time)) / referenceByTime.get(String(aligned[0].time)) - 1)) * 100 : null;
  const macdHistogram = numberOrNull(base.macd?.histogram), rsi14 = numberOrNull(base.rsi14), adx14 = numberOrNull(base.adx14);
  const metrics = {
    atr14: atr, atrPct, supertrend: st, rsi14, macdHistogram, stochasticRsi: stoch, roc10,
    adx14, plusDI14: numberOrNull(base.plusDI14), minusDI14: numberOrNull(base.minusDI14),
    vwap, vwapSlopePct, vwapDistanceAtr, relativeVolume, volumeExpansion, mfi14: mfi,
    obvSlope, bollingerBandwidthPct: bbBandwidthPct, divergence, openingRange: orb, donchianBreakout: price > Number(priorChannelHigh) ? 'BULLISH' : price < Number(priorChannelLow) ? 'BEARISH' : 'NONE',
    priceAction, candlePattern: latestPattern, previousDay, supportResistance: levels,
    cci20: numberOrNull(base.cci20), williamsR14: numberOrNull(base.williamsR14), momentum10: numberOrNull(base.momentum10),
    adLine: numberOrNull(base.adLine), historicalVolatility20: numberOrNull(base.historicalVolatility20),
    bollinger: base.bollinger, keltner: base.keltner, ichimoku: base.ichimoku,
    sma: base.sma, ema: base.ema, relativeStrengthVsNiftyPct: relativeStrengthPct,
    sectorTrend: 'UNAVAILABLE_NO_SECTOR_INDEX_MAPPING'
  };
  const category = (name, weight, long, short) => ({ name, weight, long: Math.round(long * 100) / 100, short: Math.round(short * 100) / 100 });
  const categories = [];
  // Full trend stack: available EMA alignment (55%), Supertrend (25%) and ADX-confirmed DI (20%).
  // Existing timeframe weights are preserved: 5m=8, 15m=7, 1h=5 (20 total).
  const trendContribution = (snapshot, weight, direction) => {
    if (snapshot.status !== 'AVAILABLE') return 0;
    const emaRatio = direction === 'LONG' ? snapshot.emaBullishRatio : snapshot.emaBearishRatio;
    const emaPoints = (emaRatio || 0) * weight * 0.55;
    const supertrendPoints = snapshot.supertrend?.direction === (direction === 'LONG' ? 'BULLISH' : 'BEARISH') ? weight * 0.25 : 0;
    const diAligned = snapshot.adx14 != null && snapshot.adx14 >= 20 && snapshot.directionalIndex === (direction === 'LONG' ? 'BULLISH' : 'BEARISH');
    return emaPoints + supertrendPoints + (diAligned ? weight * 0.20 : 0);
  };
  const trendLong = trendContribution(trend5, 8, 'LONG') + trendContribution(trend15, 7, 'LONG') + trendContribution(trend1h, 5, 'LONG');
  const trendShort = trendContribution(trend5, 8, 'SHORT') + trendContribution(trend15, 7, 'SHORT') + trendContribution(trend1h, 5, 'SHORT');
  categories.push(category('Trend structure', 20, trendLong, trendShort));
  const momentumLong = (rsi14 >= 52 && rsi14 <= 70 ? 5 : 0) + (macdHistogram > 0 ? 5 : 0) + (stoch.k != null && stoch.k > stoch.d && stoch.k < 85 ? 2 : 0) + (roc10 > 0 ? 3 : 0);
  const momentumShort = (rsi14 <= 48 && rsi14 >= 30 ? 5 : 0) + (macdHistogram < 0 ? 5 : 0) + (stoch.k != null && stoch.k < stoch.d && stoch.k > 15 ? 2 : 0) + (roc10 < 0 ? 3 : 0);
  categories.push(category('Momentum', 15, momentumLong, momentumShort));
  const volumeLong = (relativeVolume >= 1.2 ? 7 : relativeVolume >= 0.8 ? 4 : 0) + (volumeExpansion >= 1.15 ? 4 : 0) + (mfi >= 55 ? 2 : 0) + (obvSlope > 0 ? 2 : 0);
  const volumeShort = (relativeVolume >= 1.2 ? 7 : relativeVolume >= 0.8 ? 4 : 0) + (volumeExpansion >= 1.15 ? 4 : 0) + (mfi <= 45 ? 2 : 0) + (obvSlope < 0 ? 2 : 0);
  categories.push(category('Volume quality', 15, volumeLong, volumeShort));
  const regime = marketRegime?.status === 'AVAILABLE' ? marketRegime.regime : 'UNAVAILABLE';
  const marketLong = (regime === 'BULLISH' ? 5 : 0) + (relativeStrengthPct != null && relativeStrengthPct > 0.1 ? 10 : 0);
  const marketShort = (regime === 'BEARISH' ? 5 : 0) + (relativeStrengthPct != null && relativeStrengthPct < -0.1 ? 10 : 0);
  categories.push(category('Market and relative strength', 15, marketLong, marketShort));
  const priceLong = (orb.breakout === 'BULLISH' ? 6 : 0) + (higherHighs && higherLows ? 4 : 0) + ((closeLocation >= 0.7 && bodyRatio >= 0.35) || latestPattern === 'BULLISH_ENGULFING' || latestPattern === 'HAMMER' ? 3 : 0) + ((priorChannelHigh != null && price > priorChannelHigh) || (previousDay.high != null && price > previousDay.high) ? 2 : 0);
  const priceShort = (orb.breakout === 'BEARISH' ? 6 : 0) + (lowerHighs && lowerLows ? 4 : 0) + ((closeLocation <= 0.3 && bodyRatio >= 0.35) || latestPattern === 'BEARISH_ENGULFING' || latestPattern === 'SHOOTING_STAR' ? 3 : 0) + ((priorChannelLow != null && price < priorChannelLow) || (previousDay.low != null && price < previousDay.low) ? 2 : 0);
  categories.push(category('Price action and breakout', 15, priceLong, priceShort));
  const volatilityLong = (adx14 >= 20 ? 5 : 0) + (atrPct >= 0.15 && atrPct <= 2.5 ? 3 : 0) + (bbBandwidthPct > 0.25 ? 2 : 0);
  const volatilityShort = (adx14 >= 20 ? 5 : 0) + (atrPct >= 0.15 && atrPct <= 2.5 ? 3 : 0) + (bbBandwidthPct > 0.25 ? 2 : 0);
  categories.push(category('Volatility and trend quality', 10, volatilityLong, volatilityShort));
  const entryLong = (vwapDistanceAtr != null && vwapDistanceAtr >= -0.25 && vwapDistanceAtr <= 1.5 ? 5 : 0) + (vwapSlopePct > 0 ? 3 : 0) + (closeLocation >= 0.65 ? 2 : 0);
  const entryShort = (vwapDistanceAtr != null && vwapDistanceAtr <= 0.25 && vwapDistanceAtr >= -1.5 ? 5 : 0) + (vwapSlopePct < 0 ? 3 : 0) + (closeLocation <= 0.35 ? 2 : 0);
  categories.push(category('Entry quality', 10, entryLong, entryShort));
  const longPoints = categories.reduce((sum, item) => sum + item.long, 0);
  const shortPoints = categories.reduce((sum, item) => sum + item.short, 0);
  const side = longPoints === shortPoints ? 'NEUTRAL' : longPoints > shortPoints ? 'LONG' : 'SHORT';
  const score = Math.round(side === 'LONG' ? longPoints : side === 'SHORT' ? shortPoints : Math.max(longPoints, shortPoints));
  const entryRaw = side === 'LONG' ? entryLong : side === 'SHORT' ? entryShort : Math.max(entryLong, entryShort);
  const entryQualityScore = Math.round(entryRaw / 10 * 100);
  const coreGates = {
    ema9: { passed: side === 'LONG' ? finite(base.ema?.[9]) && finite(base.ema?.[20]) && base.ema[9] > base.ema[20] : side === 'SHORT' ? finite(base.ema?.[9]) && finite(base.ema?.[20]) && base.ema[9] < base.ema[20] : false, value: base.ema?.[9] ?? null, reference: base.ema?.[20] ?? null },
    adx: { passed: finite(adx14) && adx14 >= 20, value: adx14, minimum: 20 },
    directionalIndex: { passed: side === 'LONG' ? finite(base.plusDI14) && finite(base.minusDI14) && base.plusDI14 > base.minusDI14 : side === 'SHORT' ? finite(base.plusDI14) && finite(base.minusDI14) && base.minusDI14 > base.plusDI14 : false, plusDI: base.plusDI14 ?? null, minusDI: base.minusDI14 ?? null },
    relativeVolume: { passed: finite(relativeVolume) && relativeVolume >= Number(minRelativeVolume), value: relativeVolume, minimum: Number(minRelativeVolume) }
  };
  const coreGatesPassed = Object.values(coreGates).every(gate => gate.passed);
  const timeframeReady = trend5.status === 'AVAILABLE' && trend15.status === 'AVAILABLE' && trend1h.status === 'AVAILABLE';
  const extensionOk = vwapDistanceAtr != null && Math.abs(vwapDistanceAtr) <= 2;
  const divergenceConflict = side === 'LONG' ? divergence === 'BEARISH' : side === 'SHORT' ? divergence === 'BULLISH' : false;
  const rejectionReasons = [];
  if (!timeframeReady) rejectionReasons.push('Multi-timeframe history is incomplete: at least 50 completed candles are required for 5m, 15m and 1h.');
  if (score < Number(minScore)) rejectionReasons.push('Technical score ' + score + ' is below minimum ' + minScore + '.');
  if (entryQualityScore < 60) rejectionReasons.push('Entry quality ' + entryQualityScore + '/100 is below the minimum 60.');
  if (!extensionOk) rejectionReasons.push('Price is more than 2 ATR from VWAP or VWAP distance is unavailable.');
  if (divergenceConflict) rejectionReasons.push('Momentum divergence conflicts with the proposed direction.');
  if (relativeVolume == null) rejectionReasons.push('Relative volume is unavailable; 20 prior completed candles are required.');
  if (!coreGates.ema9.passed) rejectionReasons.push('Core gate failed: EMA 9 is not aligned with EMA 20 for the proposed direction.');
  if (!coreGates.adx.passed) rejectionReasons.push('Core gate failed: ADX is below 20 or unavailable.');
  if (!coreGates.directionalIndex.passed) rejectionReasons.push('Core gate failed: +DI / -DI does not confirm the proposed direction.');
  if (!coreGates.relativeVolume.passed) rejectionReasons.push('Core gate failed: relative volume is below ' + Number(minRelativeVolume) + '× or unavailable.');
  const executable = timeframeReady && side !== 'NEUTRAL' && score >= Number(minScore) && entryQualityScore >= 60 && extensionOk && !divergenceConflict && coreGatesPassed;
  const stopDistance = atr && atr > 0 ? atr * 1.2 : null;
  const rewardDistance = stopDistance ? stopDistance * 1.5 : null;
  const direction = side === 'LONG' ? 1 : -1;
  return {
    symbol, sector: instrument.sector, side, score, entryQualityScore,
    label: executable ? 'STRONG MULTI-FACTOR SETUP' : timeframeReady ? 'REJECTED BY TECHNICAL ENGINE' : 'INSUFFICIENT MULTI-TIMEFRAME DATA',
    entryReference: Number.isFinite(price) ? Number(price.toFixed(2)) : null,
    stopLossReference: stopDistance ? Number((price - direction * stopDistance).toFixed(2)) : null,
    targetReference: rewardDistance ? Number((price + direction * rewardDistance).toFixed(2)) : null,
    riskReward: 1.5, reasons: side === 'LONG' ? categories.filter(x => x.long > 0).map(x => x.name + ': ' + x.long + '/' + x.weight) : side === 'SHORT' ? categories.filter(x => x.short > 0).map(x => x.name + ': ' + x.short + '/' + x.weight) : [],
    rejectionReasons, executable, timeframeReady,
    indicators: { ...base, rsi14, adx14, vwap, ema: base.ema, macd: base.macd, plusDI14: base.plusDI14, minusDI14: base.minusDI14 },
    volumeRatio: relativeVolume,
    technicalAnalysis: {
      engineVersion: TECHNICAL_ENGINE_VERSION, timeframes: { '5m': trend5, '15m': trend15, '1h': trend1h },
      categories, metrics, coreGates, coreGatesPassed, entryQuality: { score: entryQualityScore, extensionOk, divergenceConflict, checks: { vwapExtension: extensionOk, noOpposingDivergence: !divergenceConflict, candleCloseStrength: side === 'LONG' ? closeLocation >= 0.65 : side === 'SHORT' ? closeLocation <= 0.35 : false } },
      weights: { trend: 20, momentum: 15, volume: 15, marketAndRelativeStrength: 15, priceActionAndBreakout: 15, volatility: 10, entryQuality: 10 }
    },
    disclaimer: 'Deterministic rule-based technical ranking, not a probability or guarantee. Sector index data is not mapped. Confirm live quote, liquidity, market regime and risk limits before execution.'
  };
}
