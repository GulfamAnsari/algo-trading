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
export const api = {
  health: () => request('/api/health'),
  kotakStatus: () => request('/api/kotak/status'),
  kotakLogin: payload => request('/api/kotak/login', { method: 'POST', body: JSON.stringify(payload) }),
  instruments: () => request('/api/kotak/instruments'),
  quotes: payload => request('/api/kotak/quotes', { method: 'POST', body: JSON.stringify(payload) }),
  historical: payload => request('/api/kotak/historical', { method: 'POST', body: JSON.stringify(payload) }),
  universe: () => request('/api/market/universe'),
  stock: symbol => request('/api/market/' + encodeURIComponent(symbol)),
  trades: () => request('/api/trades'),
  signals: () => request('/api/signals'),
  settings: () => request('/api/settings'),
  createOrder: payload => request('/api/paper/orders', { method: 'POST', body: JSON.stringify(payload) }),
  closeTrade: (id, exitPrice) => request('/api/paper/trades/' + encodeURIComponent(id) + '/close', { method: 'POST', body: JSON.stringify({ exitPrice }) })
};
