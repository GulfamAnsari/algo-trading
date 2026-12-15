const LOGIN_BASE = 'https://mis.kotaksecurities.com';
const FIN_KEY = 'neotradeapi';
let session = null;

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}. Configure it in the server .env file.`);
  return value;
}

export function parseKotakJsonResponse(text) {
  if (!text) return {};
  try { return JSON.parse(text); } catch (originalError) {
    // Some Kotak market-data responses have been observed as adjacent JSON
    // documents instead of one valid JSON envelope. Split only at complete
    // top-level JSON boundaries; never silently discard trailing bytes.
    const values = [];
    let start = -1, depth = 0, inString = false, escaped = false;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (start < 0) {
        if (/\s/.test(char)) continue;
        if (char !== '{' && char !== '[') throw originalError;
        start = index;
        depth = 1;
        continue;
      }
      if (inString) {
        if (escaped) escaped = false;
        else if (char.charCodeAt(0) === 92) escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === '{' || char === '[') depth += 1;
      else if (char === '}' || char === ']') {
        depth -= 1;
        if (depth < 0) throw originalError;
        if (depth === 0) {
          values.push(JSON.parse(text.slice(start, index + 1)));
          start = -1;
        }
      }
    }
    if (start >= 0 || inString || values.length < 2) throw originalError;
    if (values.every(Array.isArray)) return values.flat();
    if (values.every(value => value && typeof value === 'object' && !Array.isArray(value))) {
      const dataValues = values.map(value => value.data);
      if (dataValues.every(Array.isArray)) return { ...values[0], data: dataValues.flat(), kotakResponseDocuments: values.length };
      if (dataValues.every(value => value && typeof value === 'object' && !Array.isArray(value))) {
        return { ...values[0], data: Object.assign({}, ...dataValues), kotakResponseDocuments: values.length };
      }
      return { data: values, kotakResponseDocuments: values.length };
    }
    throw originalError;
  }
}

async function apiRequest(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let body;
    try { body = parseKotakJsonResponse(text); } catch (error) { throw new Error(`Kotak Neo returned an invalid JSON response (${text.length} bytes): ${error.message}`); }
    if (!response.ok) throw new Error(body?.message || body?.emsg || body?.fault?.message || `Kotak Neo API returned HTTP ${response.status}`);
    if (['error', 'ERROR'].includes(body?.status) || body?.stat === 'Not_Ok') {
      throw new Error(body.message || body.emsg || body.fault?.message || 'Kotak Neo API request failed');
    }
    return body;
  } finally { clearTimeout(timeout); }
}
export function kotakStatus() {
  return {
    configured: Boolean(process.env.KOTAK_NEO_API_TOKEN && process.env.KOTAK_NEO_MOBILE && process.env.KOTAK_NEO_UCC),
    authenticated: Boolean(session?.tradeToken && session?.baseUrl),
    liveOrdersEnabled: false,
    account: 'Kotak Neo',
    authenticatedAt: session?.authenticatedAt || null,
    note: 'Session is held in server memory and is cleared when the Node process restarts.'
  };
}
export async function loginKotakNeo({ totp, mpin }) {
  if (!/^\d{6}$/.test(String(totp || '').trim())) throw new Error('Enter the current 6-digit TOTP.');
  if (!/^\d{6}$/.test(String(mpin || '').trim())) throw new Error('Enter your 6-digit MPIN.');
  const apiToken = requiredEnv('KOTAK_NEO_API_TOKEN');
  const mobileNumber = requiredEnv('KOTAK_NEO_MOBILE');
  const ucc = requiredEnv('KOTAK_NEO_UCC');
  const commonHeaders = { Authorization: apiToken, 'neo-fin-key': FIN_KEY, 'Content-Type': 'application/json' };
  const first = await apiRequest(`${LOGIN_BASE}/login/1.0/tradeApiLogin`, {
    method: 'POST', headers: commonHeaders,
    body: JSON.stringify({ mobileNumber, ucc, totp: String(totp) })
  });
  const view = first.data;
  if (!view?.token || !view?.sid) throw new Error('Kotak Neo did not return a valid view session.');
  const second = await apiRequest(`${LOGIN_BASE}/login/1.0/tradeApiValidate`, {
    method: 'POST',
    headers: { ...commonHeaders, sid: view.sid, Auth: view.token },
    body: JSON.stringify({ mpin: String(mpin) })
  });
  const data = second.data;
  if (!data?.token || !data?.sid || !data?.baseUrl) throw new Error('Kotak Neo did not return a valid trading session.');
  session = { tradeToken: data.token, sid: data.sid, baseUrl: data.baseUrl, feedUrl: data.feedUrl || null, authenticatedAt: new Date().toISOString() };
  return { authenticated: true, authenticatedAt: session.authenticatedAt, marketFeedAvailable: Boolean(session.feedUrl), liveOrdersEnabled: false };
}
function apiBase() {
  if (session?.baseUrl) return session.baseUrl.replace(/\/$/, '');
  throw new Error('Kotak Neo login is required to discover the account-specific API base URL.');
}
async function marketGet(path) {
  return apiRequest(`${apiBase()}/${path}`, {
    method: 'GET',
    headers: { Authorization: requiredEnv('KOTAK_NEO_API_TOKEN'), 'Content-Type': 'application/json' }
  });
}
export function chunkKotakQuoteInstruments(instruments, batchSize = 25) {
  if (!Array.isArray(instruments) || !instruments.length) throw new Error('Provide one or more exchange|instrument values.');
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 25) throw new Error('Kotak quote batch size must be between 1 and 25.');
  const chunks = [];
  for (let index = 0; index < instruments.length; index += batchSize) chunks.push(instruments.slice(index, index + batchSize));
  return chunks;
}

function quoteRowsFromResponse(response) {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.data)) return response.data;
  if (Array.isArray(response?.data?.data)) return response.data.data;
  if (response?.data && typeof response.data === 'object') {
    const values = Object.values(response.data);
    if (values.length && values.every(value => value && typeof value === 'object')) return values;
  }
  return [];
}

export async function getKotakQuotes(instruments, filter = 'all') {
  const batches = chunkKotakQuoteInstruments(instruments);
  const allowedFilters = new Set(['all','52W','scrip_details','circuit_limits','ohlc','oi','depth','ltp']);
  if (!allowedFilters.has(filter)) throw new Error('Unsupported Kotak quote filter.');
  const allRows = [];
  let singleBatchResponse;
  for (const batch of batches) {
    const query = batch.map(value => {
      const item = String(value).trim();
      if (!/^(nse_cm|bse_cm|nse_fo|bse_fo|cde_fo)\|[A-Za-z0-9 _.-]+$/.test(item)) throw new Error(`Invalid Kotak instrument: ${item}`);
      return item;
    }).join(',');
    const response = await marketGet(`script-details/1.0/quotes/neosymbol/${encodeURIComponent(query).replaceAll('%2C', ',')}/${encodeURIComponent(filter)}`);
    if (batches.length === 1) singleBatchResponse = response;
    allRows.push(...quoteRowsFromResponse(response));
  }
  // Keep the original Kotak envelope for existing single-batch consumers.
  return batches.length === 1 ? singleBatchResponse : { data: allRows, batchCount: batches.length, totalInstruments: instruments.length };
}
export function isValidKotakHistoricalToken(token) {
  return /^[A-Za-z0-9 _.-]+$/.test(String(token ?? '').trim());
}

export async function getKotakHistorical({ exchange = 'nse_cm', token, fromDate, toDate, interval = '5min' }) {
  if (!token || !fromDate || !toDate) throw new Error('token, fromDate and toDate are required.');
  if (!['nse_cm','nse_fo','bse_cm','bse_fo'].includes(exchange)) throw new Error('Unsupported historical-data exchange.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) throw new Error('Dates must use YYYY-MM-DD.');
  const allowed = new Set(['1min','3min','5min','10min','15min','30min','60min','D','W']);
  if (!allowed.has(interval)) throw new Error('Unsupported candle interval.');
  const from = Date.parse(`${fromDate}T00:00:00Z`), to = Date.parse(`${toDate}T00:00:00Z`);
  const days = Math.ceil((to - from) / 86400000);
  if (!Number.isFinite(from) || !Number.isFinite(to) || days < 0) throw new Error('Invalid date range.');
  const maxDays = ['1min','3min','5min'].includes(interval) ? 30 : ['10min','15min'].includes(interval) ? 60 : ['30min','60min'].includes(interval) ? 90 : 180;
  if (days > maxDays) throw new Error(`Date range exceeds Kotak Neo's ${maxDays}-day limit for ${interval} candles.`);
  // Kotak index identifiers are case-sensitive names (for example, `Nifty 50`),
  // while equity instruments normally use compact pSymbol tokens. Spaces are valid.
  if (!isValidKotakHistoricalToken(token)) throw new Error('Invalid instrument token. Use a Kotak scrip-master token or exact supported index name.');
  const query = new URLSearchParams({ neosymbol: `${exchange}|${token}`, fromdate: fromDate, todate: toDate, interval });
  return marketGet(`market-data/1.0/historical/details?${query.toString()}`);
}
export async function getKotakInstrumentMaster() {
  return marketGet('script-details/1.0/masterscrip/file-paths');
}


function requireTradingSession() {
  if (!session?.tradeToken || !session?.sid || !session?.baseUrl) throw new Error('Authenticate Kotak Neo before using trading endpoints.');
  return session;
}

async function tradingRequest(path, payload) {
  const current = requireTradingSession();
  const headers = {
    accept: 'application/json',
    Auth: current.tradeToken,
    Sid: current.sid,
    'neo-fin-key': FIN_KEY,
    'Content-Type': 'application/x-www-form-urlencoded'
  };
  const options = payload === undefined
    ? { method: 'GET', headers }
    : { method: 'POST', headers, body: new URLSearchParams({ jData: JSON.stringify(payload) }).toString() };
  return apiRequest(`${current.baseUrl.replace(/\/$/, '')}/${path}`, options);
}

export async function placeKotakOrder({ tradingSymbol, side, quantity, price, product = 'MIS' }) {
  if (!/^[A-Z0-9&._-]+$/.test(String(tradingSymbol || ''))) throw new Error('Invalid Kotak trading symbol.');
  if (!['BUY', 'SELL'].includes(side)) throw new Error('Side must be BUY or SELL.');
  if (!Number.isSafeInteger(Number(quantity)) || Number(quantity) <= 0) throw new Error('Quantity must be a positive integer.');
  if (!Number.isFinite(Number(price)) || Number(price) <= 0) throw new Error('A positive limit price is required.');
  if (!['MIS'].includes(product)) throw new Error('Only MIS intraday product is allowed by this live integration.');
  const payload = {
    am: 'NO', dq: '0', es: 'nse_cm', mp: '0', pc: product, pf: 'N',
    pr: String(Number(price)), pt: 'L', qt: String(Number(quantity)), rt: 'DAY',
    tp: '0', ts: String(tradingSymbol), tt: side === 'BUY' ? 'B' : 'S', os: 'NEOTRADEAPI'
  };
  const result = await tradingRequest('quick/order/rule/ms/place', payload);
  const orderId = result?.nOrdNo || result?.data?.nOrdNo;
  if (result?.stat === 'Not_Ok' || !orderId) throw new Error(result?.emsg || result?.message || 'Kotak did not confirm the live order number.');
  return { orderId: String(orderId), raw: result };
}

export async function getKotakOrderBook() {
  return tradingRequest('quick/user/orders');
}

export async function getKotakTradeBook() {
  return tradingRequest('quick/user/trades');
}

export async function cancelKotakOrder(orderId) {
  if (!/^\d{8,30}$/.test(String(orderId || ''))) throw new Error('Invalid Kotak order ID.');
  const result = await tradingRequest('quick/order/cancel', { on: String(orderId), am: 'NO' });
  if (result?.stat === 'Not_Ok') throw new Error(result?.emsg || 'Kotak rejected the cancel request.');
  return result;
}


export async function placeKotakStopMarketOrder({ tradingSymbol, side, quantity, triggerPrice, product = 'MIS' }) {
  if (!/^[A-Z0-9&._-]+$/.test(String(tradingSymbol || ''))) throw new Error('Invalid Kotak trading symbol.');
  if (!['BUY', 'SELL'].includes(side)) throw new Error('Side must be BUY or SELL.');
  if (!Number.isSafeInteger(Number(quantity)) || Number(quantity) <= 0) throw new Error('Stop quantity must be a positive integer.');
  if (!Number.isFinite(Number(triggerPrice)) || Number(triggerPrice) <= 0) throw new Error('A positive SL-M trigger price is required.');
  if (product !== 'MIS') throw new Error('Only MIS intraday product is allowed by this live integration.');
  const payload = {
    am: 'NO', dq: '0', es: 'nse_cm', mp: '0', pc: product, pf: 'N',
    pr: '0', pt: 'SL-M', qt: String(Number(quantity)), rt: 'DAY',
    tp: String(Number(triggerPrice)), ts: String(tradingSymbol), tt: side === 'BUY' ? 'B' : 'S', os: 'NEOTRADEAPI'
  };
  const result = await tradingRequest('quick/order/rule/ms/place', payload);
  const orderId = result?.nOrdNo || result?.data?.nOrdNo;
  if (result?.stat === 'Not_Ok' || !orderId) throw new Error(result?.emsg || result?.message || 'Kotak did not confirm the SL-M order number.');
  return { orderId: String(orderId), raw: result };
}
