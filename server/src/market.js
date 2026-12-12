// Production market data must come from Kotak Neo. No generated or fallback prices.
export function getConfiguredInstruments() {
  const raw = process.env.KOTAK_NEO_INSTRUMENTS;
  if (!raw) return [];
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('KOTAK_NEO_INSTRUMENTS must be valid JSON.'); }
  if (!Array.isArray(parsed)) throw new Error('KOTAK_NEO_INSTRUMENTS must be a JSON array.');
  return parsed.map(item => {
    if (!item || typeof item.symbol !== 'string' || typeof item.neoSymbol !== 'string') throw new Error('Each instrument needs symbol and neoSymbol.');
    if (!/^(nse_cm|bse_cm|nse_fo|bse_fo)\\|[A-Za-z0-9 _.-]+$/.test(item.neoSymbol)) throw new Error(`Invalid neoSymbol for ${item.symbol}.`);
    return { symbol: item.symbol.toUpperCase(), name: item.name || item.symbol, sector: item.sector || 'Unclassified', neoSymbol: item.neoSymbol };
  });
}
export function normalizeKotakQuote(raw, receivedAt = new Date().toISOString()) {
  const number = value => value === null || value === undefined || value === '' ? null : Number(value);
  const ltp = number(raw?.ltp);
  const open = number(raw?.ohlc?.open), high = number(raw?.ohlc?.high), low = number(raw?.ohlc?.low), previousClose = number(raw?.ohlc?.close);
  const parseSourceTime = value => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number' || /^\\d+(\\.\\d+)?$/.test(String(value))) {
      const n = Number(value);
      const ms = n < 1e11 ? n * 1000 : n;
      const date = new Date(ms);
      return Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 2020 ? date.toISOString() : null;
    }
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 2020 ? date.toISOString() : null;
  };
  const sourceTime = parseSourceTime(raw?.lstup_time);
  const ageMs = sourceTime ? Date.now() - Date.parse(sourceTime) : null;
  const validPrice = Number.isFinite(ltp) && ltp > 0;
  const validOhlc = [open, high, low, previousClose].every(v => v === null || (Number.isFinite(v) && v >= 0))
    && (high === null || low === null || high >= low)
    && (open === null || high === null || open <= high)
    && (open === null || low === null || open >= low);
  const sourceFresh = ageMs !== null && ageMs >= -60000 && ageMs <= 120000;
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
    valid: validPrice && validOhlc,
    fresh: sourceFresh,
    tradableForSignals: validPrice && validOhlc && sourceFresh,
    dataQuality: !validPrice ? 'INVALID_LTP' : !validOhlc ? 'INVALID_OHLC' : !sourceTime ? 'MISSING_OR_INVALID_SOURCE_TIMESTAMP' : !sourceFresh ? 'STALE_OR_FUTURE_QUOTE' : 'VALID',
    depth: raw?.depth || null,
    raw
  };
}
