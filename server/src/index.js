import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { getUniverse } from './market.js';
import { calculateIndicators } from './indicators.js';
import { readJson, writeJson } from './storage.js';
import { validatePaperOrder } from './risk.js';
import { scoreInstrument } from './strategy.js';
import { kotakStatus, loginKotakNeo, getKotakQuotes, getKotakHistorical, getKotakInstrumentMaster } from './kotakNeo.js';

const app = express();
const PORT = Number(process.env.PORT || 4000);
const HOST = process.env.HOST || '127.0.0.1';

async function getMarketUniverse() {
  const cached = await readJson('candles.json', null);
  const today = new Date().toISOString().slice(0, 10);
  if (cached?.date === today && cached.universe) return cached.universe;
  const universe = getUniverse();
  await writeJson('candles.json', { date: today, source: universe.source, universe });
  return universe;
}
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'algo-trading-workbench', mode: 'paper', liveTradingEnabled: false }));
app.get('/api/kotak/status', (_req, res) => res.json(kotakStatus()));
app.post('/api/kotak/login', async (req, res, next) => {
  try {
    const result = await loginKotakNeo({ totp: req.body.totp, mpin: req.body.mpin });
    res.json(result);
  } catch (e) { next(e); }
});
app.get('/api/kotak/instruments', async (_req, res, next) => {
  try { res.json(await getKotakInstrumentMaster()); } catch (e) { next(e); }
});
app.post('/api/kotak/quotes', async (req, res, next) => {
  try { res.json(await getKotakQuotes(req.body.instruments, req.body.filter || 'all')); } catch (e) { next(e); }
});
app.post('/api/kotak/historical', async (req, res, next) => {
  try { res.json(await getKotakHistorical(req.body)); } catch (e) { next(e); }
});

app.get('/api/market/universe', async (_req, res, next) => {
  try {
    const universe = await getMarketUniverse();
    res.json({ source: universe.source, stocks: universe.stocks.map(({ candles, ...stock }) => ({ ...stock, candles: candles.slice(-80) })), indices: universe.indices.map(({ candles, ...index }) => ({ ...index, candles: candles.slice(-80) })) });
  } catch (e) { next(e); }
});
app.get('/api/market/:symbol', async (req, res, next) => {
  try {
    const universe = await getMarketUniverse();
    const item = [...universe.stocks, ...universe.indices].find(x => x.symbol.toLowerCase() === req.params.symbol.toLowerCase());
    if (!item) return res.status(404).json({ error: 'Symbol not found in demo universe.' });
    res.json({ source: universe.source, ...item, indicators: calculateIndicators(item.candles) });
  } catch (e) { next(e); }
});
app.get('/api/settings', async (_req, res, next) => { try { res.json(await readJson('settings.json', {})); } catch (e) { next(e); } });
app.put('/api/settings', async (req, res, next) => {
  try {
    const current = await readJson('settings.json', {});
    const nextSettings = { ...current, ...req.body, liveTradingEnabled: false, mode: 'paper' };
    res.json(await writeJson('settings.json', nextSettings));
  } catch (e) { next(e); }
});
app.get('/api/trades', async (_req, res, next) => { try { res.json(await readJson('trades.json', [])); } catch (e) { next(e); } });
app.get('/api/signals', async (_req, res, next) => {
  try {
    const universe = await getMarketUniverse();
    const signals = universe.stocks.map(scoreInstrument).sort((a, b) => b.score - a.score);
    res.json({ source: universe.source, scoring: 'rule-based; not probability', signals });
  } catch (e) { next(e); }
});

app.post('/api/paper/orders', async (req, res, next) => {
  try {
    const order = req.body;
    const settings = await readJson('settings.json', {});
    const trades = await readJson('trades.json', []);
    const openTrades = trades.filter(t => t.status === 'OPEN');
    const risk = validatePaperOrder(order, settings, trades, openTrades);
    if (!risk.valid) return res.status(400).json({ error: 'Order rejected by risk controls.', risk });
    const now = new Date().toISOString();
    const trade = {
      id: crypto.randomUUID(), symbol: String(order.symbol || '').toUpperCase(),
      side: order.side, entry: Number(order.entry), stopLoss: Number(order.stopLoss),
      target: Number(order.target), quantity: risk.quantity, riskReward: risk.riskReward,
      riskBudget: risk.riskBudget, status: 'OPEN', mode: 'PAPER',
      createdAt: now, updatedAt: now, pnl: 0
    };
    if (!trade.symbol) return res.status(400).json({ error: 'Symbol is required.' });
    trades.unshift(trade);
    await writeJson('trades.json', trades);
    const orders = await readJson('orders.json', []);
    orders.unshift({ id: crypto.randomUUID(), tradeId: trade.id, symbol: trade.symbol, side: trade.side, type: 'PAPER_MARKET', status: 'SIMULATED_FILLED', quantity: trade.quantity, price: trade.entry, createdAt: now });
    await writeJson('orders.json', orders);
    res.status(201).json({ trade, risk });
  } catch (e) { next(e); }
});

app.post('/api/paper/trades/:id/close', async (req, res, next) => {
  try {
    const exitPrice = Number(req.body.exitPrice);
    if (!Number.isFinite(exitPrice) || exitPrice <= 0) return res.status(400).json({ error: 'A positive exitPrice is required.' });
    const trades = await readJson('trades.json', []);
    const trade = trades.find(t => t.id === req.params.id);
    if (!trade) return res.status(404).json({ error: 'Trade not found.' });
    if (trade.status !== 'OPEN') return res.status(409).json({ error: 'Trade is already closed.' });
    trade.exit = exitPrice;
    trade.pnl = Number(((trade.side === 'BUY' ? exitPrice - trade.entry : trade.entry - exitPrice) * trade.quantity).toFixed(2));
    trade.status = 'CLOSED';
    trade.closedAt = new Date().toISOString();
    trade.updatedAt = trade.closedAt;
    await writeJson('trades.json', trades);
    res.json(trade);
  } catch (e) { next(e); }
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error.' });
});
app.listen(PORT, HOST, () => console.log(`API listening on http://${HOST}:${PORT}`));