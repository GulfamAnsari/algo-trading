const request = async (url, options) => {
  const response = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
};
export const api = {
  health: () => request('/api/health'),
  universe: () => request('/api/market/universe'),
  stock: symbol => request('/api/market/' + encodeURIComponent(symbol)),
  trades: () => request('/api/trades'),
  signals: () => request('/api/signals'),
  settings: () => request('/api/settings'),
  createOrder: payload => request('/api/paper/orders', { method: 'POST', body: JSON.stringify(payload) }),
  closeTrade: (id, exitPrice) => request('/api/paper/trades/' + id + '/close', { method: 'POST', body: JSON.stringify({ exitPrice }) })
};