// Production market data must come from Kotak Neo. No generated or fallback prices.
const SYMBOL_PATTERN = /^(nse_cm|bse_cm|nse_fo|bse_fo)\|[^,\/]+$/;

export function getConfiguredInstruments() {
  const raw = process.env.KOTAK_NEO_INSTRUMENTS;
  if (!raw) return [];
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('KOTAK_NEO_INSTRUMENTS must be valid JSON.'); }
  if (!Array.isArray(parsed)) throw new Error('KOTAK_NEO_INSTRUMENTS must be a JSON array.');
  const seen = new Set();
  return parsed.map(item => {
    if (!item || typeof item.symbol !== 'string' || typeof item.neoSymbol !== 'string') throw new Error('Each instrument needs symbol and neoSymbol.');
    const symbol = item.symbol.trim().toUpperCase();
    const neoSymbol = item.neoSymbol.trim();
    if (!symbol || !SYMBOL_PATTERN.test(neoSymbol)) throw new Error(`Invalid instrument configuration for ${item.symbol || 'unknown'}.`);
    if (seen.has(symbol)) throw new Error(`Duplicate configured instrument: ${symbol}.`);
    seen.add(symbol);
    return { symbol, name: item.name || symbol, sector: item.sector || 'Unclassified', neoSymbol };
  });
}

export function normalizeKotakQuote(raw, receivedAt = new Date().toISOString()) {
  const number = value => value === null || value === undefined || value === '' ? null : Number(value);
  const ltp = number(raw?.ltp);
  const open = number(raw?.ohlc?.open), high = number(raw?.ohlc?.high), low = number(raw?.ohlc?.low), previousClose = number(raw?.ohlc?.close);
  const parseSourceTime = value => {
    if (value === null || value === undefined || value === '') return null;
    let date;
    if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value).trim())) {
      const n = Number(value);
      date = new Date(n < 1e11 ? n * 1000 : n);
    } else {
      date = new Date(String(value).trim());
    }
    return Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 2020
      ? date.toISOString()
      : null;
  };
  const sourceTime = parseSourceTime(raw?.lstup_time);
  const ageMs = sourceTime ? Date.parse(receivedAt) - Date.parse(sourceTime) : null;
  const validPrice = Number.isFinite(ltp) && ltp > 0;
  const ohlcValues = [open, high, low, previousClose];
  const validOhlc = ohlcValues.every(v => Number.isFinite(v) && v > 0)
    && high >= Math.max(open, low, ltp)
    && low <= Math.min(open, high, ltp)
    && previousClose > 0;
  const sourceFresh = ageMs !== null && ageMs >= 0 && ageMs <= 120000;
  const valid = validPrice && validOhlc;
  return {
    symbol: raw?.display_symbol || raw?.exchange_token || 'UNKNOWN',
    exchange: raw?.exchange || null,
    instrumentToken: raw?.exchange_token || null,
    ltp: validPrice ? ltp : null,
    change: number(raw?.change),
    changePercent: number(raw?.per_change),
    volume: number(raw?.last_volume),
    ohlc: { open, high, low, previousClose },
    sourceTimestamp: sourceTime,
    receivedAt,
    ageMs,
    valid,
    fresh: sourceFresh,
    tradableForSignals: valid && sourceFresh,
    dataQuality: !validPrice ? 'INVALID_LTP' : !validOhlc ? 'INVALID_OR_INCOMPLETE_OHLC' : !sourceTime ? 'MISSING_OR_INVALID_SOURCE_TIMESTAMP' : !sourceFresh ? 'STALE_OR_FUTURE_QUOTE' : 'VALID',
    depth: raw?.depth || null,
    raw
  };
}
