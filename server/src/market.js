// Kotak Neo is the sole market-data source. Never manufacture prices or source timestamps.
import { readFileSync } from 'node:fs';
const SYMBOL_PATTERN = /^(nse_cm|bse_cm|nse_fo|bse_fo)\|[^,\/]+$/;

export function getConfiguredInstruments() {
  const raw = process.env.KOTAK_NEO_INSTRUMENTS;
  let parsed = [];
  if (raw) {
    try { parsed = JSON.parse(raw); } catch { throw new Error('KOTAK_NEO_INSTRUMENTS must be valid JSON.'); }
    if (!Array.isArray(parsed)) throw new Error('KOTAK_NEO_INSTRUMENTS must be a JSON array.');
  }
  let imported = [];
  try {
    const rawMap = readFileSync(new URL('../data/universe-map.json', import.meta.url), 'utf8');
    let stored;
    try { stored = JSON.parse(rawMap); } catch (error) {
      throw new Error(`Local data file universe-map.json contains invalid JSON (${Buffer.byteLength(rawMap, 'utf8')} bytes): ${error.message}`);
    }
    imported = Array.isArray(stored.instruments) ? stored.instruments : [];
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const merged = new Map(imported.map(item => [String(item.symbol).trim().toUpperCase(), item]));
  const envSeen = new Set();
  for (const item of parsed) {
    const symbol = String(item?.symbol || '').trim().toUpperCase();
    if (envSeen.has(symbol)) throw new Error(`Duplicate configured instrument: ${symbol}.`);
    envSeen.add(symbol);
    const previous = merged.get(symbol);
    merged.set(symbol, { ...previous, ...item, universes: [...new Set([...(previous?.universes || []), ...(item?.universes || [])])] });
  }
  parsed = [...merged.values()];
  const seen = new Set();
  return parsed.map(item => {
    if (!item || typeof item.symbol !== 'string' || typeof item.neoSymbol !== 'string') throw new Error('Each instrument needs symbol and neoSymbol.');
    const symbol = item.symbol.trim().toUpperCase();
    const neoSymbol = item.neoSymbol.trim();
    if (!symbol || !SYMBOL_PATTERN.test(neoSymbol)) throw new Error(`Invalid instrument configuration for ${item.symbol || 'unknown'}.`);
    if (seen.has(symbol)) throw new Error(`Duplicate configured instrument: ${symbol}.`);
    seen.add(symbol);
    const universes = Array.isArray(item.universes) ? item.universes.map(value => String(value).trim().toUpperCase()).filter(value => ['NIFTY50', 'NIFTY100'].includes(value)) : [];
    return { symbol, name: String(item.name || symbol), sector: String(item.sector || 'Unclassified'), neoSymbol, universes, universe: universes[0] || 'CUSTOM' };
  });
}

function parseSourceTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  let date;
  if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value).trim())) {
    const numeric = Number(value);
    date = new Date(numeric < 1e11 ? numeric * 1000 : numeric);
  } else {
    // Reject non-standard date strings rather than accepting implementation-specific guesses.
    const text = String(value).trim();
    date = new Date(text);
  }
  return Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 2020 ? date.toISOString() : null;
}

export function normalizeKotakQuote(raw, receivedAt = new Date().toISOString()) {
  const number = value => value === null || value === undefined || value === '' ? null : Number(value);
  const ltp = number(raw?.ltp);
  const open = number(raw?.ohlc?.open), high = number(raw?.ohlc?.high), low = number(raw?.ohlc?.low), previousClose = number(raw?.ohlc?.close);
  const sourceTimestamp = parseSourceTimestamp(raw?.lstup_time);
  const receivedMs = Date.parse(receivedAt);
  const sourceMs = sourceTimestamp ? Date.parse(sourceTimestamp) : NaN;
  const ageMs = Number.isFinite(sourceMs) && Number.isFinite(receivedMs) ? receivedMs - sourceMs : null;
  const validPrice = Number.isFinite(ltp) && ltp > 0;
  const validOhlc = [open, high, low, previousClose].every(v => Number.isFinite(v) && v > 0)
    && high >= Math.max(open, low, ltp) && low <= Math.min(open, high, ltp);
  const fresh = ageMs !== null && ageMs >= 0 && ageMs <= 120000;
  const valid = validPrice && validOhlc;
  const dataQuality = !validPrice ? 'INVALID_LTP'
    : !validOhlc ? 'INVALID_OR_INCOMPLETE_OHLC'
    : !sourceTimestamp ? 'MISSING_OR_INVALID_SOURCE_TIMESTAMP'
    : !fresh ? 'STALE_OR_FUTURE_QUOTE' : 'VALID';
  return {
    symbol: raw?.display_symbol || raw?.pTrdSymbol || raw?.exchange_token || 'UNKNOWN',
    exchange: raw?.exchange || raw?.pExchSeg || null,
    instrumentToken: raw?.exchange_token || raw?.pSymbol || null,
    ltp: validPrice ? ltp : null,
    change: number(raw?.change),
    changePercent: number(raw?.per_change),
    volume: number(raw?.last_volume),
    ohlc: { open, high, low, previousClose },
    sourceTimestamp,
    receivedAt,
    ageMs,
    valid,
    fresh,
    tradableForSignals: valid && fresh,
    dataQuality,
    depth: raw?.depth || null,
    raw
  };
}

export function extractKotakQuoteRows(response) {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.data)) return response.data;
  if (Array.isArray(response?.data?.data)) return response.data.data;
  if (response?.data && typeof response.data === 'object') {
    const values = Object.values(response.data);
    if (values.length && values.every(value => value && typeof value === 'object')) return values;
  }
  return [];
}
