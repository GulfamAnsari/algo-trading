const LOGIN_BASE = 'https://mis.kotaksecurities.com';
const FIN_KEY = 'neotradeapi';
let session = null;

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}. Copy .env.example to .env and configure Kotak Neo credentials.`);
  return value;
}
async function apiRequest(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let body;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!response.ok) throw new Error(body?.message || body?.emsg || `Kotak Neo API returned HTTP ${response.status}`);
  if (body?.status === 'error' || body?.stat === 'Not_Ok' || body?.status === 'ERROR') {
    throw new Error(body.message || body.emsg || 'Kotak Neo API request failed');
  }
  return body;
}
export function kotakStatus() {
  return {
    configured: Boolean(process.env.KOTAK_NEO_API_TOKEN && process.env.KOTAK_NEO_MOBILE && process.env.KOTAK_NEO_UCC),
    authenticated: Boolean(session?.tradeToken && session?.baseUrl),
    liveOrdersEnabled: false,
    account: 'Kotak Neo',
    note: 'Session is in server memory and is cleared when the Node process restarts.'
  };
}
export async function loginKotakNeo({ totp, mpin }) {
  if (!/^\d{6}$/.test(String(totp || ''))) throw new Error('Enter the current 6-digit TOTP from your authenticator.');
  if (!/^\d{6}$/.test(String(mpin || ''))) throw new Error('Enter your 6-digit MPIN.');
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
function getSession() {
  if (!session?.tradeToken || !session?.baseUrl) throw new Error('Kotak Neo is not authenticated. Complete TOTP and MPIN login first.');
  return session;
}
async function neoGet(path) {
  const s = getSession();
  return apiRequest(`${s.baseUrl.replace(/\/$/, '')}/${path}`, {
    method: 'GET',
    headers: { Authorization: requiredEnv('KOTAK_NEO_API_TOKEN'), 'Content-Type': 'application/json' }
  });
}
export async function getKotakQuotes(instruments, filter = 'all') {
  if (!Array.isArray(instruments) || !instruments.length) throw new Error('Provide at least one instrument as exchange|token or exchange|index name.');
  const query = instruments.map(x => String(x).trim()).join(',');
  if (query.length > 1800) throw new Error('Quote request is too large; split it into smaller batches.');
  const safeQuery = query.replaceAll(' ', '%20');
  const path = `script-details/1.0/quotes/neosymbol/${safeQuery}/${encodeURIComponent(filter)}`;
  return neoGet(path);
}
export async function getKotakHistorical({ exchange = 'nse_cm', token, fromDate, toDate, interval = '5min' }) {
  if (!token || !fromDate || !toDate) throw new Error('token, fromDate and toDate are required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) throw new Error('Dates must use YYYY-MM-DD.');
  const allowed = new Set(['1min','3min','5min','10min','15min','30min','60min','D','W']);
  if (!allowed.has(interval)) throw new Error('Unsupported interval. Use 1min, 3min, 5min, 10min, 15min, 30min, 60min, D or W.');
  const days = Math.ceil((Date.parse(toDate) - Date.parse(fromDate)) / 86400000);
  if (days < 0) throw new Error('toDate must be on or after fromDate.');
  const maxDays = ['1min','3min','5min'].includes(interval) ? 30 : ['10min','15min'].includes(interval) ? 60 : ['30min','60min'].includes(interval) ? 90 : 180;
  if (days > maxDays) throw new Error(`Date range exceeds Kotak Neo's ${maxDays}-day limit for ${interval} candles.`);
  const query = new URLSearchParams({ neosymbol: `${exchange}|${token}`, fromdate: fromDate, todate: toDate, interval });
  return neoGet(`market-data/1.0/historical/details?${query.toString()}`);
}
export async function getKotakInstrumentMaster() {
  return neoGet('script-details/1.0/masterscrip/file-paths');
}
