import { getKotakInstrumentMaster } from './kotakNeo.js';
import { readJson, writeJson } from './storage.js';

function csvRows(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], next = text[i + 1];
    if (quoted) {
      if (ch === '"' && next === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (field.length || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  return rows.filter(item => item.some(value => value !== ''));
}

function collectUrls(value, output = []) {
  if (typeof value === 'string' && /^https?:\/\//i.test(value) && /\.csv(?:\?|$)/i.test(value)) output.push(value);
  else if (Array.isArray(value)) value.forEach(item => collectUrls(item, output));
  else if (value && typeof value === 'object') Object.values(value).forEach(item => collectUrls(item, output));
  return output;
}

export async function refreshKotakNseMaster() {
  const paths = await getKotakInstrumentMaster();
  const urls = [...new Set(collectUrls(paths))];
  const url = urls.find(item => /nse_cm/i.test(item));
  if (!url) throw new Error('Kotak Neo scrip-master response did not contain an NSE cash CSV URL.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  let csv;
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Kotak scrip-master download failed with HTTP ${response.status}.`);
    csv = await response.text();
  } finally { clearTimeout(timeout); }
  const rows = csvRows(csv);
  if (rows.length < 2) throw new Error('Kotak NSE cash scrip master is empty or malformed.');
  const headers = rows[0].map(value => value.trim());
  const index = name => headers.findIndex(header => header.toLowerCase() === name.toLowerCase());
  const symbolIndex = index('pSymbol'), segmentIndex = index('pExchSeg'), tradingIndex = index('pTrdSymbol');
  if ([symbolIndex, segmentIndex, tradingIndex].some(value => value < 0)) {
    throw new Error('Kotak scrip master is missing required pSymbol, pExchSeg or pTrdSymbol columns.');
  }
  const instruments = rows.slice(1).map(row => ({
    pSymbol: String(row[symbolIndex] || '').trim(),
    pExchSeg: String(row[segmentIndex] || '').trim(),
    pTrdSymbol: String(row[tradingIndex] || '').trim()
  })).filter(item => item.pSymbol && item.pExchSeg.toLowerCase() === 'nse_cm' && /-EQ$/i.test(item.pTrdSymbol));
  if (!instruments.length) throw new Error('No NSE equity instruments were found in the downloaded scrip master.');
  const payload = { provider: 'KOTAK_NEO', sourceUrl: url, fetchedAt: new Date().toISOString(), count: instruments.length, instruments };
  await writeJson('instrument-master.json', payload);
  return { provider: payload.provider, fetchedAt: payload.fetchedAt, count: payload.count };
}

export async function searchKotakNseMaster(query = '') {
  const master = await readJson('instrument-master.json', null);
  if (!master?.instruments?.length) return { ready: false, count: 0, results: [], message: 'Refresh the Kotak scrip master first.' };
  const q = String(query).trim().toUpperCase();
  const results = master.instruments.filter(item => !q || item.pTrdSymbol.toUpperCase().includes(q) || item.pSymbol.toUpperCase() === q)
    .slice(0, 50)
    .map(item => ({ symbol: item.pTrdSymbol.replace(/-EQ$/i, ''), tradingSymbol: item.pTrdSymbol, pSymbol: item.pSymbol, neoSymbol: `nse_cm|${item.pSymbol}` }));
  return { ready: true, fetchedAt: master.fetchedAt, count: master.count, results };
}


const INDEX_CONSTITUENT_URLS = {
  NIFTY50: 'https://www.niftyindices.com/IndexConstituent/ind_nifty50list.csv',
  NIFTY100: 'https://www.niftyindices.com/IndexConstituent/ind_nifty100list.csv'
};

export async function refreshNiftyUniverses() {
  const master = await readJson('instrument-master.json', null);
  if (!master?.instruments?.length) throw new Error('Refresh the Kotak NSE cash scrip master before importing index constituents.');
  const byTradingSymbol = new Map(master.instruments.map(item => [item.pTrdSymbol.toUpperCase(), item]));
  const memberships = new Map();
  const reports = [];
  for (const [universe, url] of Object.entries(INDEX_CONSTITUENT_URLS)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    let body;
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AlgoTradingWorkbench/1.0)',
          'Referer': 'https://www.niftyindices.com/indices/equity/broad-based-indices',
          'Accept': 'text/csv,*/*'
        }
      });
      if (!response.ok) throw new Error(`${universe} constituent download failed with HTTP ${response.status}.`);
      body = await response.text();
    } finally { clearTimeout(timeout); }
    const rows = csvRows(body);
    const headers = (rows[0] || []).map(value => value.replace(/^\\uFEFF/, '').trim());
    const column = name => headers.findIndex(value => value.toLowerCase() === name.toLowerCase());
    const symbolCol = column('Symbol'), nameCol = column('Company Name'), sectorCol = column('Industry');
    if (symbolCol < 0) throw new Error(`${universe} CSV is missing its Symbol column.`);
    let mapped = 0, missing = 0;
    for (const row of rows.slice(1)) {
      const symbol = String(row[symbolCol] || '').trim().toUpperCase();
      if (!symbol || symbol === 'SYMBOL') continue;
      const masterItem = byTradingSymbol.get(`${symbol}-EQ`) || byTradingSymbol.get(symbol);
      if (!masterItem) { missing++; continue; }
      const current = memberships.get(symbol) || {
        symbol,
        name: String(row[nameCol] || symbol).trim(),
        sector: String(row[sectorCol] || 'Unclassified').trim(),
        neoSymbol: `nse_cm|${masterItem.pSymbol}`,
        universes: []
      };
      if (!current.universes.includes(universe)) current.universes.push(universe);
      memberships.set(symbol, current);
      mapped++;
    }
    reports.push({ universe, source: url, constituentRows: rows.length - 1, mapped, missing });
  }
  const instruments = [...memberships.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
  if (!instruments.length) throw new Error('No index constituents could be mapped to the downloaded Kotak scrip master.');
  const result = { provider: 'NIFTY_INDICES + KOTAK_NEO', fetchedAt: new Date().toISOString(), reports, instruments };
  await writeJson('universe-map.json', result);
  return { provider: result.provider, fetchedAt: result.fetchedAt, reports, mappedInstruments: instruments.length };
}
