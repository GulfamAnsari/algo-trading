const request = async (url, options = {}) => {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) throw new Error((data && data.error) || (data && data.message) || `Request failed (${response.status})`);
  return data;
};

// Keep named exports as well as the api object: existing screens may import either form.
export const kotakStatus = () => request('/api/kotak/status');
export const kotakLogin = payload => request('/api/kotak/login', { method: 'POST', body: JSON.stringify(payload) });
export const getKotakStatus = kotakStatus;
export const loginKotakNeo = kotakLogin;

export const api = {
  health: () => request('/api/health'),
  aiStatus: () => request('/api/ai/status'),
  kotakStatus,
  kotakLogin,
  getKotakStatus,
  loginKotakNeo,
  instruments: () => request('/api/kotak/instruments'),
  refreshInstrumentMaster: () => request('/api/kotak/instruments/refresh', { method: 'POST' }),
  searchInstruments: q => request('/api/kotak/instruments/search?q=' + encodeURIComponent(q || '')),
  quotes: payload => request('/api/kotak/quotes', { method: 'POST', body: JSON.stringify(payload) }),
  historical: payload => request('/api/kotak/historical', { method: 'POST', body: JSON.stringify(payload) }),
  universe: () => request('/api/market/universe'),
  stock: symbol => request('/api/market/' + encodeURIComponent(symbol)),
  trades: () => request('/api/trades'),
  signals: (universe, symbol) => request('/api/signals?' + new URLSearchParams({ ...(universe ? { universe } : {}), ...(symbol ? { symbol } : {}) }).toString()),
  signalHistory: limit => request('/api/signals/history' + (limit ? '?limit=' + encodeURIComponent(limit) : '')),
  tradingConfig: () => request('/api/trading/config'),
  updateStrategies: strategies => request('/api/trading/strategies', { method: 'PATCH', body: JSON.stringify({ strategies }) }),
  refreshUniverses: () => request('/api/trading/universes/refresh', { method: 'POST' }),
  startTrading: payload => request('/api/trading/session/start', { method: 'POST', body: JSON.stringify(payload) }),
  stopTrading: () => request('/api/trading/session/stop', { method: 'POST' }),
  armLive: confirmation => request('/api/live/arm', { method: 'POST', body: JSON.stringify({ confirmation }) }),
  disarmLive: () => request('/api/live/disarm', { method: 'POST' }),
  settings: () => request('/api/settings'),
  updateSettings: payload => {
    const keys = ['capital', 'riskPerTradePct', 'maxDailyLossPct', 'maxTradesPerDay', 'maxConcurrentPositions', 'minimumRiskReward', 'minSignalScore', 'minVolumeMultiplier', 'targetRiskReward', 'cooldownMinutes', 'maxConsecutiveLosses', 'allowLong', 'allowShort'];
    const settings = Object.fromEntries(keys.filter(key => payload?.[key] !== undefined).map(key => [key, payload[key]]));
    return request('/api/settings', { method: 'PUT', body: JSON.stringify(settings) });
  },
  createOrder: payload => request('/api/paper/orders', { method: 'POST', body: JSON.stringify(payload) }),
  monitorPaper: () => request('/api/paper/monitor', { method: 'POST' }),
  closeTrade: id => request('/api/paper/trades/' + encodeURIComponent(id) + '/close', { method: 'POST' }),
  closeAllTrades: () => request('/api/paper/trades/close-all', { method: 'POST' })
};
