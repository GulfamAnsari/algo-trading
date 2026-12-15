const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const sum = a => a.reduce((s, v) => s + v, 0);

export function sma(values, period) {
  return values.map((_, i) => i + 1 < period ? null : mean(values.slice(i + 1 - period, i + 1)));
}
export function ema(values, period) {
  const k = 2 / (period + 1); let prev = null;
  return values.map((v, i) => {
    if (i + 1 < period) return null;
    if (prev === null) prev = mean(values.slice(0, period));
    else prev = v * k + prev * (1 - k);
    return prev;
  });
}
export function rsi(values, period = 14) {
  const out = Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) { const d = values[i] - values[i - 1]; gain += Math.max(d, 0); loss += Math.max(-d, 0); }
  let ag = gain / period, al = loss / period;
  out[period] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    ag = (ag * (period - 1) + Math.max(d, 0)) / period;
    al = (al * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  return out;
}
export function calculateIndicators(candles) {
  const c = candles.map(x => x.close), h = candles.map(x => x.high), l = candles.map(x => x.low), v = candles.map(x => x.volume);
  const tr = candles.map((x, i) => i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - c[i - 1]), Math.abs(x.low - c[i - 1])));
  const atr = sma(tr, 14);
  const ema12 = ema(c, 12), ema26 = ema(c, 26);
  const macd = c.map((_, i) => ema12[i] == null || ema26[i] == null ? null : ema12[i] - ema26[i]);
  const macdSignal = ema(macd.map(x => x ?? 0), 9);
  const typical = candles.map(x => (x.high + x.low + x.close) / 3);
  // Intraday VWAP must reset at each trading session, not accumulate across
  // the multi-day historical lookback used for EMA/RSI warm-up.
  let pv = 0, vol = 0, sessionKey = null;
  const sessionOf = value => {
    const raw = String(value ?? '');
    const numeric = /^\d+([.]\d+)?$/.test(raw) ? Number(raw) : null;
    const parsed = numeric !== null ? new Date(numeric < 1e11 ? numeric * 1000 : numeric).getTime() : Date.parse(raw);
    if (!Number.isFinite(parsed)) return raw.slice(0, 10);
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(parsed));
  };
  const vwap = typical.map((p, i) => {
    const key = sessionOf(candles[i]?.time);
    if (key !== sessionKey) { pv = 0; vol = 0; sessionKey = key; }
    pv += p * v[i]; vol += v[i];
    return vol ? pv / vol : null;
  });
  const upper = [], lower = [];
  const mid = sma(c, 20);
  c.forEach((_, i) => {
    if (i < 19) { upper.push(null); lower.push(null); return; }
    const slice = c.slice(i - 19, i + 1), m = mid[i];
    const sd = Math.sqrt(mean(slice.map(x => (x - m) ** 2)));
    upper.push(m + 2 * sd); lower.push(m - 2 * sd);
  });
  const gains = [], losses = [];
  for (let i = 0; i < c.length; i++) {
    const d = i ? c[i] - c[i - 1] : 0;
    gains.push(Math.max(d, 0)); losses.push(Math.max(-d, 0));
  }
  const mfiRaw = candles.map((x, i) => typical[i] * v[i] * (i && typical[i] > typical[i - 1] ? 1 : -1));
  const mfi = c.map((_, i) => {
    if (i < 14) return null;
    const slice = mfiRaw.slice(i - 13, i + 1), pos = sum(slice.filter(x => x > 0)), neg = Math.abs(sum(slice.filter(x => x < 0)));
    return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  });
  const obv = []; let running = 0;
  c.forEach((x, i) => { if (i && x > c[i - 1]) running += v[i]; else if (i && x < c[i - 1]) running -= v[i]; obv.push(running); });
  const stoch = c.map((x, i) => {
    if (i < 13) return null;
    const hh = Math.max(...h.slice(i - 13, i + 1)), ll = Math.min(...l.slice(i - 13, i + 1));
    return hh === ll ? 50 : ((x - ll) / (hh - ll)) * 100;
  });
  const cci = c.map((_, i) => {
    if (i < 19) return null;
    const t = typical.slice(i - 19, i + 1), m = mean(t), md = mean(t.map(x => Math.abs(x - m)));
    return md ? (typical[i] - m) / (0.015 * md) : 0;
  });
  const plusDM = [], minusDM = [];
  for (let i = 0; i < candles.length; i++) {
    const up = i ? h[i] - h[i - 1] : 0, down = i ? l[i - 1] - l[i] : 0;
    plusDM.push(up > down && up > 0 ? up : 0); minusDM.push(down > up && down > 0 ? down : 0);
  }
  const atrSafe = atr.map(x => x || 0);
  const plusDI = sma(plusDM, 14).map((x, i) => x == null || !atrSafe[i] ? null : 100 * x / atrSafe[i]);
  const minusDI = sma(minusDM, 14).map((x, i) => x == null || !atrSafe[i] ? null : 100 * x / atrSafe[i]);
  const dx = c.map((_, i) => plusDI[i] == null || minusDI[i] == null || plusDI[i] + minusDI[i] === 0 ? null : 100 * Math.abs(plusDI[i] - minusDI[i]) / (plusDI[i] + minusDI[i]));
  const adx = sma(dx.map(x => x ?? 0), 14);
  const highest = c.map((_, i) => i < 19 ? null : Math.max(...h.slice(i - 19, i + 1)));
  const lowest = c.map((_, i) => i < 19 ? null : Math.min(...l.slice(i - 19, i + 1)));
  const psar = c.map((x, i) => i ? (c[i - 1] < c[i - 2] ? Math.max(l[i - 1], l[i - 2]) : Math.min(h[i - 1], h[i - 2])) : x);
  const last = a => a.length ? a[a.length - 1] : null;
  const lastValue = a => last(a);
  const lastCandle = candles.at(-1) || {};
  const prior = candles.at(-2) || {};
  const pivot = (prior.high + prior.low + prior.close) / 3;
  const conversion = c.length >= 9 ? (Math.max(...h.slice(-9)) + Math.min(...l.slice(-9))) / 2 : null;
  const base = c.length >= 26 ? (Math.max(...h.slice(-26)) + Math.min(...l.slice(-26))) / 2 : null;
  const chikou = c.length >= 52 ? (Math.max(...h.slice(-52)) + Math.min(...l.slice(-52))) / 2 : null;
  const keltnerMid = ema(c, 20);
  const williamsR = c.map((value, i) => {
    if (i < 13) return null;
    const hh = Math.max(...h.slice(i - 13, i + 1)), ll = Math.min(...l.slice(i - 13, i + 1));
    return hh === ll ? -50 : ((hh - value) / (hh - ll)) * -100;
  });
  const momentum10 = c.map((value, i) => i < 10 ? null : value - c[i - 10]);
  const roc10 = c.map((value, i) => i < 10 || !c[i - 10] ? null : (value / c[i - 10] - 1) * 100);
  const adLine = [];
  let adRunning = 0;
  candles.forEach((candle, i) => {
    const range = candle.high - candle.low;
    const multiplier = range > 0 ? ((candle.close - candle.low) - (candle.high - candle.close)) / range : 0;
    adRunning += multiplier * (Number(candle.volume) || 0);
    adLine.push(adRunning);
  });
  const logReturns = c.map((value, i) => i && c[i - 1] > 0 && value > 0 ? Math.log(value / c[i - 1]) : null);
  const historicalVolatility = c.map((_, i) => {
    if (i < 20) return null;
    const sample = logReturns.slice(i - 19, i + 1);
    if (sample.some(value => value == null)) return null;
    const avg = mean(sample);
    const variance = mean(sample.map(value => (value - avg) ** 2));
    return Math.sqrt(variance) * Math.sqrt(252 * 75) * 100;
  });
  const ichimokuTenkan = c.map((_, i) => i < 8 ? null : (Math.max(...h.slice(i - 8, i + 1)) + Math.min(...l.slice(i - 8, i + 1))) / 2);
  const ichimokuKijun = c.map((_, i) => i < 25 ? null : (Math.max(...h.slice(i - 25, i + 1)) + Math.min(...l.slice(i - 25, i + 1))) / 2);
  const ichimokuSpanB = c.map((_, i) => i < 51 ? null : (Math.max(...h.slice(i - 51, i + 1)) + Math.min(...l.slice(i - 51, i + 1))) / 2);
  const ichimokuSpanA = ichimokuTenkan.map((value, i) => value == null || ichimokuKijun[i] == null ? null : (value + ichimokuKijun[i]) / 2);
  const bollingerBandwidth = c.map((_, i) => upper[i] == null || lower[i] == null || !mid[i] ? null : (upper[i] - lower[i]) / mid[i] * 100);
  return {
    price: lastCandle.close,
    ema: { 9: last(ema(c, 9)), 20: last(ema(c, 20)), 50: last(ema(c, 50)), 100: last(ema(c, 100)), 200: last(ema(c, 200)) },
    sma: { 20: last(mid), 50: last(sma(c, 50)), 100: last(sma(c, 100)), 200: last(sma(c, 200)) },
    rsi14: last(rsi(c)), macd: { line: last(macd), signal: last(macdSignal), histogram: last(macd.map((x, i) => x == null || macdSignal[i] == null ? null : x - macdSignal[i])) },
    stochastic14: last(stoch), cci20: last(cci), williamsR14: last(williamsR), momentum10: last(momentum10), roc10: last(roc10), vwap: last(vwap), obv: last(obv), mfi14: last(mfi), adLine: last(adLine), adLineSeries: adLine.slice(-30), historicalVolatility20: last(historicalVolatility),
    atr14: last(atr), atrPct: last(atr) && lastCandle.close ? last(atr) / lastCandle.close * 100 : null,
    bollinger: { upper: last(upper), middle: last(mid), lower: last(lower), bandwidthPct: last(bollingerBandwidth) },
    keltner: { middle: last(keltnerMid), upper: last(keltnerMid) == null || last(atr) == null ? null : last(keltnerMid) + 1.5 * last(atr), lower: last(keltnerMid) == null || last(atr) == null ? null : last(keltnerMid) - 1.5 * last(atr) },
    adx14: last(adx), plusDI14: last(plusDI), minusDI14: last(minusDI), supertrendProxy: last(ema(c, 10)), parabolicSar: last(psar),
    donchian20: { upper: last(highest), lower: last(lowest) },
    ichimoku: { tenkan: last(ichimokuTenkan), kijun: last(ichimokuKijun), spanA: last(ichimokuSpanA), spanB: last(ichimokuSpanB), cloud: last(ichimokuSpanA) == null || last(ichimokuSpanB) == null ? 'UNAVAILABLE' : lastCandle.close > Math.max(last(ichimokuSpanA), last(ichimokuSpanB)) ? 'ABOVE' : lastCandle.close < Math.min(last(ichimokuSpanA), last(ichimokuSpanB)) ? 'BELOW' : 'INSIDE' },
    pivots: { pivot, r1: 2 * pivot - prior.low, s1: 2 * pivot - prior.high, r2: pivot + prior.high - prior.low, s2: pivot - prior.high + prior.low },
    volume: last(v), volumeSma20: last(sma(v, 20)), obvSeries: obv.slice(-30)
  };
}