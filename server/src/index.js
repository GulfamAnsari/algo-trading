import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { calculateIndicators } from './indicators.js';
import { evaluateTechnicalSetup, aggregateCandles, TECHNICAL_ENGINE_VERSION, TECHNICAL_TIMEFRAMES } from './technicalEngine.js';
import { evaluateMarketRegime, marketRegimeAllows } from './marketRegime.js';
import { readJson, writeJson } from './storage.js';
import { validatePaperOrder, DEFAULT_RISK_SETTINGS } from './risk.js';
import { scoreInstrument, STRATEGY_KEYS, DEFAULT_STRATEGY_SETTINGS, normalizeStrategySettings } from './strategy.js';
import { kotakStatus, loginKotakNeo, getKotakQuotes, getKotakHistorical, getKotakInstrumentMaster, placeKotakOrder, placeKotakStopMarketOrder, getKotakOrderBook, getKotakTradeBook, cancelKotakOrder } from './kotakNeo.js';
import { getConfiguredInstruments, normalizeKotakQuote, extractKotakQuoteRows } from './market.js';
import { refreshKotakNseMaster, searchKotakNseMaster, refreshNiftyUniverses } from './instrumentMaster.js';
import { armLiveTrading, disarmLiveTrading, liveTradingStatus, requireLiveTradingArmed } from './liveGate.js';
import { createHistoricalDataLoader } from './historicalData.js';
import { getAiIntelligence, getAiHealth } from './aiClient.js';

const parseCandleEpoch = value => {
  if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value ?? '').trim())) {
    const numeric = Number(value);
    const date = new Date(numeric < 1e11 ? numeric * 1000 : numeric);
    return Number.isFinite(date.getTime()) ? date.getTime() : null;
  }
  const raw = String(value ?? '').trim();
  // Kotak timestamps without an explicit offset are exchange-local (IST).
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const normalized = !hasZone && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:[.]\d+)?)?$/.test(raw)
    ? `${raw.replace(' ', 'T')}+05:30`
    : raw;
  const epoch = Date.parse(normalized);
  return Number.isFinite(epoch) ? epoch : null;
};

function readArrayPayload(value, filename) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    for (const key of ['snapshots', 'audit', 'records', 'items', 'data']) {
      if (Array.isArray(value[key])) return value[key];
    }
  }
  if (value == null) return [];
  throw new Error(`Local data file ${filename} must contain an array (or a supported array envelope); found ${typeof value}.`);
}

const loadHistoricalCandles = createHistoricalDataLoader({
  fetchCandles: getKotakHistorical,
  minIntervalMs: 1200,
  cacheTtlMs: 4 * 60 * 1000,
  maxRetries: 3,
  baseRateLimitCooldownMs: 15000,
  maxRateLimitCooldownMs: 60000
});


const NIFTY50_INDEX_SYMBOL = String(process.env.KOTAK_NIFTY50_INDEX_SYMBOL || 'nse_cm|Nifty 50').trim();
async function loadNifty50MarketRegime(fromDate, toDate) {
  try {
    const [exchange, token] = NIFTY50_INDEX_SYMBOL.split('|');
    if (exchange !== 'nse_cm' || !token) throw new Error('KOTAK_NIFTY50_INDEX_SYMBOL must be an exact nse_cm|pSymbol value from the Kotak scrip master.');
    const response = await loadHistoricalCandles(`market-index:${NIFTY50_INDEX_SYMBOL}:${fromDate}:${toDate}:5min`, { exchange, token, fromDate, toDate, interval: '5min' });
    const rows = response?.data?.candles;
    if (!Array.isArray(rows)) throw new Error('Kotak returned no NIFTY 50 historical candles.');
    const parsed = rows.map(row => {
      if (!Array.isArray(row) || row.length < 6) return null;
      const [time, open, high, low, close, volume] = row;
      const epoch = parseCandleEpoch(time), values = [open, high, low, close, volume].map(Number);
      if (epoch === null || epoch > Date.now() + 60000 || !values.every(Number.isFinite) || values[0] <= 0 || values[1] < Math.max(values[0], values[2], values[3]) || values[2] > Math.min(values[0], values[3]) || values[4] < 0) return null;
      return { time, epoch, open: values[0], high: values[1], low: values[2], close: values[3], volume: values[4] };
    }).filter(Boolean).sort((a,b) => a.epoch-b.epoch);
    const unique = parsed.filter((c,i) => i===0 || c.epoch!==parsed[i-1].epoch);
    const completed = unique.filter(c => c.epoch + 300000 <= Date.now()).map(({epoch,...c}) => c);
    const result = evaluateMarketRegime(completed);
    return { ...result, referenceCloses: completed.slice(-13).map(candle => ({ time: candle.time, close: candle.close })), symbol: NIFTY50_INDEX_SYMBOL, dataSource: 'KOTAK_NEO_HISTORICAL', diagnostics: { received: rows.length, invalid: rows.length-parsed.length, duplicates: parsed.length-unique.length, incomplete: unique.length-completed.length } };
  } catch (error) {
    return { status: 'UNAVAILABLE', index: 'NIFTY 50', symbol: NIFTY50_INDEX_SYMBOL, regime: 'UNAVAILABLE', score: null, error: error.message, failClosed: true };
  }
}
const app = express();
const PORT = Number(process.env.PORT || 4000);
// Every server start begins with live execution disarmed; paper mode is the default.
const HOST = process.env.HOST || '127.0.0.1';
disarmLiveTrading();
app.disable('x-powered-by');
app.use(cors({ origin: (process.env.CORS_ORIGIN || 'http://localhost:5173').split(',').map(x => x.trim()) }));
app.use(express.json({ limit: '64kb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'algo-trading-workbench', marketDataMode: 'KOTAK_NEO_ONLY', tradingMode: liveTradingStatus().armed ? 'LIVE_ARMED' : 'PAPER_ONLY', liveTrading: liveTradingStatus() }));
app.get('/api/live/status', (_req, res) => res.json(liveTradingStatus()));
app.get('/api/ai/status', async (_req, res) => res.json(await getAiHealth()));
app.post('/api/live/arm', (req, res) => {
  try { res.json(armLiveTrading(req.body?.confirmation)); } catch (e) { res.status(403).json({ error: e.message }); }
});
app.post('/api/live/disarm', (_req, res) => res.json(disarmLiveTrading()));
app.get('/api/live/orders', async (_req, res, next) => {
  try { requireLiveTradingArmed(); res.json(await getKotakOrderBook()); } catch (e) { next(e); }
});
app.get('/api/live/trades', async (_req, res, next) => {
  try { requireLiveTradingArmed(); res.json(await getKotakTradeBook()); } catch (e) { next(e); }
});
app.post('/api/live/orders', async (req, res, next) => {
  try {
    requireLiveTradingArmed();
    const symbol = String(req.body?.symbol || '').trim().toUpperCase();
    const instrument = getConfiguredInstruments().find(item => item.symbol === symbol);
    if (!instrument) return res.status(400).json({ error: 'Instrument is not configured from the Kotak scrip master.' });
    const quoteResponse = await getKotakQuotes([instrument.neoSymbol], 'all');
    const quoteRows = extractKotakQuoteRows(quoteResponse);
    if (!quoteRows.length) return res.status(409).json({ error: 'Kotak returned no quote. No order submitted.' });
    const quote = normalizeKotakQuote(quoteRows[0]);
    if (!quote.tradableForSignals) return res.status(409).json({ error: 'Live order blocked: quote is stale or invalid.', dataQuality: quote.dataQuality });
    const master = await searchKotakNseMaster(symbol);
    const matched = master.results.find(item => item.symbol === symbol);
    if (!matched) return res.status(409).json({ error: 'Trading symbol could not be resolved from the current Kotak scrip master.' });
    const settings = await readJson('settings.json', {});
    const trades = await readJson('trades.json', []);
    const openTrades = trades.filter(t => t.status === 'OPEN');
    const risk = validatePaperOrder({ ...req.body, symbol, entry: quote.ltp }, settings, trades, openTrades);
    if (!risk.valid) return res.status(400).json({ error: 'Live order rejected by risk controls.', risk });
    const maxNotional = Number(process.env.KOTAK_NEO_MAX_ORDER_VALUE || 25000);
    if (risk.estimatedExposure > maxNotional) return res.status(400).json({ error: 'Order exceeds configured live notional cap.', maxNotional, risk });
    const tick = 0.05;
    const rawLimit = quote.ltp * (req.body.side === 'BUY' ? 1.001 : 0.999);
    const limitPrice = Number((Math.round(rawLimit / tick) * tick).toFixed(2));
    const placed = await placeKotakOrder({ tradingSymbol: matched.tradingSymbol, side: req.body.side, quantity: risk.quantity, price: limitPrice });
    const now = new Date().toISOString();
    const orders = await readJson('orders.json', []);
    orders.unshift({ id: crypto.randomUUID(), brokerOrderId: placed.orderId, symbol, side: req.body.side, type: 'LIVE_LIMIT', status: 'SUBMITTED', quantity: risk.quantity, limitPrice, stopLoss: Number(req.body.stopLoss), target: Number(req.body.target), createdAt: now, source: 'KOTAK_NEO' });
    await writeJson('orders.json', orders);
    res.status(202).json({ submitted: true, brokerOrderId: placed.orderId, symbol, quantity: risk.quantity, limitPrice, risk, warning: 'Order submitted; verify final fill state in the Kotak order book before assuming a position exists.' });
  } catch (e) { next(e); }
});
app.get('/api/live/positions', async (_req, res, next) => {
  try { requireLiveTradingArmed(); res.json(await readJson('live-positions.json', [])); } catch (e) { next(e); }
});

// Reconcile broker-confirmed fills and attach a broker-side SL-M order for every newly filled quantity.
// This route deliberately fails closed if Kotak's order book does not expose a recognized filled-quantity field.
app.post('/api/live/reconcile', async (_req, res, next) => {
  try {
    requireLiveTradingArmed();
    const [book, storedOrders, positions] = await Promise.all([
      getKotakOrderBook(), readJson('orders.json', []), readJson('live-positions.json', [])
    ]);
    const rows = Array.isArray(book) ? book : Array.isArray(book?.data) ? book.data : Array.isArray(book?.data?.data) ? book.data.data : [];
    const actions = [];
    for (const order of storedOrders.filter(item => item.source === 'KOTAK_NEO' && item.brokerOrderId && ['LIVE_LIMIT', 'LIVE_SIGNAL_ENTRY'].includes(item.type))) {
      const broker = rows.find(row => String(row.nOrdNo || row.orderNo || row.order_id || '') === String(order.brokerOrderId));
      if (!broker) { actions.push({ brokerOrderId: order.brokerOrderId, status: 'NOT_FOUND_IN_ORDERBOOK' }); continue; }
      const status = String(broker.ordSt || broker.orderStatus || broker.status || '').toLowerCase();
      const filledRaw = broker.fldQty ?? broker.filledQty ?? broker.flQty ?? broker.fillshares;
      const filledQty = Number(filledRaw);
      if (!Number.isSafeInteger(filledQty) || filledQty <= 0) {
        actions.push({ brokerOrderId: order.brokerOrderId, status: status || 'UNKNOWN', protection: 'WAITING_FOR_RECOGNIZED_FILLED_QUANTITY' });
        continue;
      }
      if (['rejected', 'cancelled', 'canceled'].some(value => status.includes(value))) {
        order.status = status.toUpperCase();
        actions.push({ brokerOrderId: order.brokerOrderId, status: order.status });
        continue;
      }
      const position = positions.find(item => item.entryOrderId === String(order.brokerOrderId));
      const protectedQty = Number(position?.protectedQuantity || 0);
      if (filledQty <= protectedQty) {
        actions.push({ brokerOrderId: order.brokerOrderId, filledQty, protectedQty, protection: 'UP_TO_DATE' });
        continue;
      }
      const instrument = getConfiguredInstruments().find(item => item.symbol === order.symbol);
      if (!instrument) { actions.push({ brokerOrderId: order.brokerOrderId, error: 'Instrument mapping missing; no stop submitted.' }); continue; }
      const master = await searchKotakNseMaster(order.symbol);
      const matched = master.results.find(item => item.symbol === order.symbol);
      if (!matched) { actions.push({ brokerOrderId: order.brokerOrderId, error: 'Scrip master mapping missing; no stop submitted.' }); continue; }
      const averageFillPrice = Number(broker.avgPrc || order.limitPrice || 0);
      if (!position && Number(order.stopLossPct) > 0 && averageFillPrice > 0) {
        const direction = order.side === 'BUY' ? 1 : -1;
        const distance = averageFillPrice * Number(order.stopLossPct) / 100;
        order.stopLoss = Number((averageFillPrice - direction * distance).toFixed(2));
        order.target = Number((averageFillPrice + direction * distance * 1.5).toFixed(2));
        await writeJson('orders.json', storedOrders);
      }
      const stop = Number(position?.stopLoss || order.stopLoss);
      if (!Number.isFinite(stop) || stop <= 0) { actions.push({ brokerOrderId: order.brokerOrderId, error: 'Stored stop-loss is invalid; no stop submitted.' }); continue; }
      const positionRecord = position || {
        id: crypto.randomUUID(), symbol: order.symbol, entrySide: order.side, entryOrderId: String(order.brokerOrderId),
        entryPrice: averageFillPrice, stopLoss: stop, target: Number(order.target || 0),
        filledQuantity: 0, protectedQuantity: 0, protectiveOrders: [], status: 'OPEN', createdAt: new Date().toISOString()
      };
      // Persist intent before contacting Kotak. A crash in this window is surfaced for manual reconciliation, not blindly retried.
      positionRecord.protectionState = 'SUBMITTING';
      positionRecord.updatedAt = new Date().toISOString();
      if (!positions.some(item => item.entryOrderId === positionRecord.entryOrderId)) positions.unshift(positionRecord);
      await writeJson('live-positions.json', positions);
      try {
        const stopSide = order.side === 'BUY' ? 'SELL' : 'BUY';
        const stopOrder = await placeKotakStopMarketOrder({ tradingSymbol: matched.tradingSymbol, side: stopSide, quantity: filledQty - protectedQty, triggerPrice: stop });
        positionRecord.protectiveOrders.push({ brokerOrderId: stopOrder.orderId, quantity: filledQty - protectedQty, triggerPrice: stop, status: 'SUBMITTED', createdAt: new Date().toISOString() });
        positionRecord.protectedQuantity = filledQty;
        positionRecord.filledQuantity = filledQty;
        positionRecord.protectionState = 'SUBMITTED';
        positionRecord.updatedAt = new Date().toISOString();
        order.status = status.toUpperCase() || 'PARTIALLY_FILLED';
        await writeJson('live-positions.json', positions);
        await writeJson('orders.json', storedOrders);
        actions.push({ brokerOrderId: order.brokerOrderId, filledQty, protectedQty: filledQty, protectiveStopOrderId: stopOrder.orderId, protection: 'SL_M_SUBMITTED' });
      } catch (error) {
        positionRecord.protectionState = 'SUBMISSION_FAILED';
        positionRecord.protectionError = error.message;
        positionRecord.updatedAt = new Date().toISOString();
        await writeJson('live-positions.json', positions);
        actions.push({ brokerOrderId: order.brokerOrderId, filledQty, error: error.message, protection: 'FAILED_MANUAL_INTERVENTION_REQUIRED' });
      }
    }
    res.json({ reconciled: true, actions, positions: positions.length, warning: 'SL-M submission acknowledgement is not proof of broker acceptance or a live protective stop. Verify each protective order in Kotak order book immediately.' });
  } catch (e) { next(e); }
});

let lastAutomaticCycleAt = 0;
async function executeGeneratedLiveSignals() {
  if (process.env.KOTAK_NEO_AUTO_EXECUTION !== 'true') return { skipped: true, reason: 'Automatic execution flag is disabled.' };
  const session = await readJson('trading-session.json', { running: false });
  if (!session.running || session.mode !== 'LIVE') return { skipped: true, reason: 'No active LIVE strategy session.' };
  requireLiveTradingArmed();
  const local = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const minutes = local.getHours() * 60 + local.getMinutes();
  if (local.getDay() === 0 || local.getDay() === 6 || minutes < 9 * 60 + 20 || minutes >= 15 * 60) return { skipped: true, reason: 'Outside the automatic entry window (09:20–15:00 IST).' };
  const response = await fetch(`http://127.0.0.1:${PORT}/api/signals?universe=${encodeURIComponent(session.universe)}`);
  if (!response.ok) throw new Error(`Signal generation failed with HTTP ${response.status}.`);
  const payload = await response.json();
  const candidates = (payload.signals || []).filter(item => item.executable && item.score >= 80).sort((a, b) => b.score - a.score);
  if (!candidates.length) return { submitted: [], reason: 'No eligible generated signals.' };
  const [settings, orders, positions] = await Promise.all([
    readJson('settings.json', {}), readJson('orders.json', []), readJson('live-positions.json', [])
  ]);
  const liveTrades = positions.map(item => ({ ...item, createdAt: item.createdAt, status: item.status, pnl: Number(item.pnl || 0) }));
  const openPositions = positions.filter(item => item.status === 'OPEN' && Number(item.filledQuantity || 0) > 0);
  const pendingEntries = orders.filter(item => ['LIVE_SIGNAL_ENTRY', 'LIVE_LIMIT'].includes(item.type) && item.status === 'SUBMITTED');
  const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const entriesToday = orders.filter(item => ['LIVE_SIGNAL_ENTRY', 'LIVE_LIMIT'].includes(item.type) && item.createdAt && new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(item.createdAt)) === todayKey).length;
  if (entriesToday >= 3) return { skipped: true, reason: 'Maximum three live entry orders per day reached.' };
  const submitted = [];
  for (const signal of candidates) {
    if (submitted.length >= 1 || openPositions.length + pendingEntries.length + submitted.length >= 2) break;
    const alreadyAttempted = orders.some(item => item.type === 'LIVE_SIGNAL_ENTRY' && item.symbol === signal.symbol && Date.now() - Date.parse(item.createdAt || 0) < 24 * 60 * 60 * 1000);
    if (alreadyAttempted) continue;
    const instrument = getConfiguredInstruments().find(item => item.symbol === signal.symbol);
    if (!instrument) continue;
    const master = await searchKotakNseMaster(signal.symbol);
    const matched = master.results.find(item => item.symbol === signal.symbol);
    if (!matched) continue;
    const side = signal.orderSide;
    const entry = Number(signal.entryReference);
    const stopDistance = entry * Number(session.stopLossPct) / 100;
    const direction = side === 'BUY' ? 1 : -1;
    const stopLoss = Number((entry - direction * stopDistance).toFixed(2));
    const target = Number((entry + direction * stopDistance * 1.5).toFixed(2));
    const risk = validatePaperOrder({ symbol: signal.symbol, side, entry, stopLoss, target }, settings, liveTrades, openPositions);
    if (!risk.valid) { rejections.push(`${signal.symbol}: ${risk.errors.join(' ')}`); continue; }
    const maxNotional = Number(process.env.KOTAK_NEO_MAX_ORDER_VALUE || 25000);
    if (risk.estimatedExposure > maxNotional) continue;
    const tick = 0.05;
    const rawLimit = entry * (side === 'BUY' ? 1.001 : 0.999);
    const limitPrice = Number((Math.round(rawLimit / tick) * tick).toFixed(2));
    const placed = await placeKotakOrder({ tradingSymbol: matched.tradingSymbol, side, quantity: risk.quantity, price: limitPrice });
    const now = new Date().toISOString();
    orders.unshift({
      id: crypto.randomUUID(), brokerOrderId: placed.orderId, symbol: signal.symbol, side,
      type: 'LIVE_SIGNAL_ENTRY', status: 'SUBMITTED', quantity: risk.quantity, limitPrice,
      stopLoss, target, signalScore: signal.score, signalGeneratedAt: payload.generatedAt,
      quoteTimestamp: signal.quoteTimestamp, stopLossPct: Number(session.stopLossPct), createdAt: now, source: 'KOTAK_NEO'
    });
    await writeJson('orders.json', orders);
    submitted.push({ symbol: signal.symbol, side, brokerOrderId: placed.orderId, quantity: risk.quantity, limitPrice, stopLoss, target, score: signal.score });
  }
  return { submitted, candidateCount: candidates.length, warning: 'Entry orders are pending until broker fill reconciliation. Protective SL-M orders are created only by /api/live/reconcile after filled quantity is confirmed.' };
}

app.post('/api/live/auto/run', async (_req, res, next) => {
  try { res.json(await executeGeneratedLiveSignals()); } catch (e) { next(e); }
});

app.post('/api/live/orders/:id/cancel', async (req, res, next) => {
  try { requireLiveTradingArmed(); res.json(await cancelKotakOrder(req.params.id)); } catch (e) { next(e); }
});
app.get('/api/kotak/status', (_req, res) => res.json(kotakStatus()));
app.post('/api/kotak/login', async (req, res, next) => {
  try { res.json(await loginKotakNeo({ totp: req.body.totp, mpin: req.body.mpin })); } catch (e) { next(e); }
});
app.get('/api/kotak/instruments', async (_req, res, next) => {
  try { res.json(await getKotakInstrumentMaster()); } catch (e) { next(e); }
});

app.post('/api/kotak/instruments/refresh', async (_req, res, next) => {
  try { res.json(await refreshKotakNseMaster()); } catch (e) { next(e); }
});
app.get('/api/kotak/instruments/search', async (req, res, next) => {
  try { res.json(await searchKotakNseMaster(req.query.q || '')); } catch (e) { next(e); }
});

app.post('/api/kotak/quotes', async (req, res, next) => {
  try {
    const result = await getKotakQuotes(req.body.instruments, req.body.filter || 'all');
    const rows = extractKotakQuoteRows(result);
    const receivedAt = new Date().toISOString();
    res.json({ provider: 'KOTAK_NEO', receivedAt, quotes: rows.map(row => normalizeKotakQuote(row, receivedAt)), liveOrdersEnabled: false });
  } catch (e) { next(e); }
});
app.post('/api/kotak/historical', async (req, res, next) => {
  try {
    const historicalKey = `${req.body.exchange || 'nse_cm'}:${req.body.token}:${req.body.fromDate}:${req.body.toDate}:${req.body.interval || '5min'}`;
    const result = await loadHistoricalCandles(historicalKey, req.body);
    const rows = result?.data?.candles;
    if (!Array.isArray(rows)) return res.status(502).json({ error: 'Kotak Neo historical response did not contain a candles array.', provider: 'KOTAK_NEO' });
    const candles = rows.map(row => {
      if (!Array.isArray(row) || row.length < 6) throw new Error('Kotak Neo returned a malformed candle row.');
      const [time, open, high, low, close, volume, oi] = row;
      const values = [open, high, low, close, volume].map(Number);
      if (!time || !values.every(Number.isFinite) || values[0] <= 0 || values[1] < Math.max(values[0], values[3], values[2]) || values[2] > Math.min(values[0], values[3]) || values[4] < 0) throw new Error('Kotak Neo returned an invalid candle.');
      return { time, open: values[0], high: values[1], low: values[2], close: values[3], volume: values[4], openInterest: oi ?? null, source: 'KOTAK_NEO' };
    });
    res.json({ provider: 'KOTAK_NEO', interval: result.interval || req.body.interval, candles, count: candles.length });
  } catch (e) { next(e); }
});

app.get('/api/market/universe', async (_req, res, next) => {
  try {
    const instruments = getConfiguredInstruments();
    if (!instruments.length) return res.status(503).json({ error: 'No real instruments configured. Set KOTAK_NEO_INSTRUMENTS using pSymbol values from the Kotak scrip master.', source: null, stocks: [], indices: [] });
    const result = await getKotakQuotes(instruments.map(x => x.neoSymbol), 'all');
    const rows = extractKotakQuoteRows(result);
    const receivedAt = new Date().toISOString();
    const quotes = rows.map(row => normalizeKotakQuote(row, receivedAt));
    const byToken = new Map(quotes.map(q => [`${q.exchange}|${q.instrumentToken}`, q]));
    const mapped = instruments.map(instrument => ({ ...instrument, quote: byToken.get(instrument.neoSymbol) || quotes.find(q => q.instrumentToken === instrument.neoSymbol.split('|')[1]) || null }));
    res.json({ provider: 'KOTAK_NEO', receivedAt, source: 'KOTAK NEO API', marketDataValid: mapped.length > 0 && mapped.every(x => x.quote?.valid), signalEligible: mapped.length > 0 && mapped.every(x => x.quote?.tradableForSignals), instruments: mapped, quotes, liveOrdersEnabled: false });
  } catch (e) { next(e); }
});
app.get('/api/market/:symbol', async (req, res, next) => {
  try {
    const instruments = getConfiguredInstruments();
    const instrument = instruments.find(x => x.symbol.toLowerCase() === req.params.symbol.toLowerCase());
    if (!instrument) return res.status(404).json({ error: 'Instrument is not configured from Kotak scrip master.' });
    const result = await getKotakQuotes([instrument.neoSymbol], 'all');
    const rows = extractKotakQuoteRows(result);
    if (!rows.length) return res.status(502).json({ error: 'Kotak Neo returned no quote for this instrument.' });
    const quote = normalizeKotakQuote(rows[0]);
    res.json({ provider: 'KOTAK_NEO', ...instrument, quote, indicators: null, signalEligible: quote.tradableForSignals });
  } catch (e) { next(e); }
});
app.get('/api/signals', async (_req, res, next) => {
  try {
    const requestedUniverse = String(_req.query.universe || 'ALL').trim().toUpperCase();
    const allInstruments = getConfiguredInstruments();
    let instruments = requestedUniverse === 'ALL' ? allInstruments : allInstruments.filter(item => requestedUniverse === 'CUSTOM' ? item.universe === 'CUSTOM' : item.universes.includes(requestedUniverse));
    const requestedSymbol = String(_req.query.symbol || '').trim().toUpperCase();
    if (requestedSymbol) instruments = instruments.filter(item => item.symbol.toUpperCase() === requestedSymbol);
    if (!instruments.length) return res.status(503).json({ error: requestedSymbol ? `Symbol ${requestedSymbol} is not configured in ${requestedUniverse}.` : requestedUniverse === 'ALL' ? 'Configure instruments from Kotak scrip master first.' : `No Kotak instruments are mapped to ${requestedUniverse}. Add universe membership to KOTAK_NEO_INSTRUMENTS.`, signals: [], provider: 'KOTAK_NEO' });
    const now = new Date();
    const toDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const from = new Date(now.getTime() - 20 * 86400000);
    const fromDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(from);
    const output = [];
    const failures = [];
    const strategySettings = normalizeStrategySettings(await readJson('strategy-settings.json', DEFAULT_STRATEGY_SETTINGS));
    const tradingSettings = { ...DEFAULT_RISK_SETTINGS, ...(await readJson('settings.json', {})) };
    const minSignalScore = Number(tradingSettings.minSignalScore);
    const marketRegime = await loadNifty50MarketRegime(fromDate, toDate);
    for (let offset = 0; offset < instruments.length; offset += 5) {
      const batch = instruments.slice(offset, offset + 5);
      const results = await Promise.all(batch.map(async instrument => {
        try {
          const token = instrument.neoSymbol.split('|')[1];
          const request = { exchange: 'nse_cm', token, fromDate, toDate, interval: '5min' };
          const response = await loadHistoricalCandles(`${token}:${fromDate}:${toDate}:5min`, request);
          const rows = response?.data?.candles;
          if (!Array.isArray(rows)) throw new Error('No historical candles returned.');
          const candles = rows.map(row => {
            if (!Array.isArray(row) || row.length < 6) return null;
            const [time, open, high, low, close, volume] = row;
            const epoch = parseCandleEpoch(time);
            const values = [open, high, low, close, volume].map(Number);
            if (epoch === null || epoch > Date.now() + 60000 || !values.every(Number.isFinite) || values[0] <= 0 || values[1] < Math.max(values[0], values[2], values[3]) || values[2] > Math.min(values[0], values[3]) || values[4] < 0) return null;
            return { time, epoch, open: values[0], high: values[1], low: values[2], close: values[3], volume: values[4] };
          }).filter(Boolean).sort((a, b) => a.epoch - b.epoch);
          const uniqueRows = candles.filter((candle, index) => index === 0 || candle.epoch !== candles[index - 1].epoch);
          // Kotak timestamps identify the candle start. Never score an in-progress 5-minute bar.
          const completedRows = uniqueRows.filter(candle => candle.epoch + 5 * 60 * 1000 <= Date.now());
          const uniqueCandles = completedRows.map(({ epoch, ...candle }) => candle);
          const diagnostics = {
            requestedFrom: fromDate, requestedTo: toDate, interval: '5min',
            receivedCandles: Array.isArray(rows) ? rows.length : 0,
            discardedInvalidCandles: (Array.isArray(rows) ? rows.length : 0) - candles.length,
            discardedDuplicateCandles: candles.length - uniqueRows.length,
            validUniqueCandles: uniqueRows.length, completedCandles: uniqueCandles.length,
            discardedIncompleteCandles: uniqueRows.length - completedRows.length,
            firstCandleAt: uniqueCandles[0]?.time || null,
            lastCompletedCandleAt: uniqueCandles.at(-1)?.time || null
          };
          if (uniqueCandles.length < 50) {
            const ai = await getAiIntelligence({ symbol: instrument.symbol, candles: uniqueCandles.slice(-250), technicalScore: 0, side: 'NEUTRAL', marketRegime: marketRegime.regime });
            return { symbol: instrument.symbol, side: 'NEUTRAL', score: 0, executable: false, ai, scanStatus: 'INSUFFICIENT_DATA',
              label: 'INSUFFICIENT VALIDATED CANDLES', candleCount: uniqueCandles.length, diagnostics,
              rejectionReasons: [`Only ${uniqueCandles.length} completed valid 5-minute candles; at least 50 are required.`], reasons: [] };
          }
          const candles15m = aggregateCandles(uniqueCandles, 15);
          const candles1h = aggregateCandles(uniqueCandles, 60);
          const scored = evaluateTechnicalSetup({ instrument, candles5m: uniqueCandles, candles15m, candles1h, marketRegime, marketReferenceCloses: marketRegime.referenceCloses || [], minScore: minSignalScore, minRelativeVolume: Number(tradingSettings.minVolumeMultiplier) });
          // AI is shadow-only and cannot change technical eligibility or order decisions.
          const ai = await getAiIntelligence({ symbol: instrument.symbol, candles: uniqueCandles.slice(-250), technicalScore: scored.score, side: scored.side, marketRegime: marketRegime.regime });
          return { ...scored, ai, candleCount: uniqueCandles.length, timeframeCounts: { '5m': uniqueCandles.length, '15m': candles15m.length, '1h': candles1h.length }, diagnostics, timeframe: '5min', dataSource: 'KOTAK_NEO_HISTORICAL' };
        } catch (error) {
          failures.push({ symbol: instrument.symbol, error: error.message });
          return { symbol: instrument.symbol, side: 'NEUTRAL', score: 0, executable: false, ai: { status: 'DATA_UNAVAILABLE', reason: error.message, probabilityStatus: 'DATA_UNAVAILABLE', newsSentiment: { status: 'NOT_RUN', label: 'NEUTRAL' }, regime: { status: 'NOT_RUN', label: 'UNAVAILABLE' }, anomaly: { status: 'NOT_RUN' } }, scanStatus: 'DATA_UNAVAILABLE', label: 'DATA UNAVAILABLE', dataError: error.message, rejectionReasons: [`Historical data error: ${error.message}`], reasons: [] };
        }
      }));
      output.push(...results);
    }
    const candidates = output.filter(signal => signal.executable && signal.entryQualityScore >= 60 && signal.score >= Number(tradingSettings.minSignalScore) && (signal.side === 'LONG' ? tradingSettings.allowLong !== false : tradingSettings.allowShort !== false) && signal.volumeRatio != null && signal.volumeRatio >= Number(tradingSettings.minVolumeMultiplier) && marketRegimeAllows(marketRegime, signal.side, signal.score, tradingSettings.minSignalScore));
    let quotes = [];
    let quoteError = null;
    try {
      const response = await getKotakQuotes(instruments.map(item => item.neoSymbol), 'all');
      quotes = extractKotakQuoteRows(response).map(row => normalizeKotakQuote(row));
    } catch (error) {
      // Keep the per-stock technical scan visible even if the quote endpoint fails.
      // No stock can qualify for execution without a fresh verified quote.
      quoteError = error.message;
    }
    const blockedByQuote = [];
    const signals = candidates.map(signal => {
      const instrument = instruments.find(item => item.symbol === signal.symbol);
      const quote = quotes.find(item => item.instrumentToken === instrument?.neoSymbol.split('|')[1] || item.symbol === signal.symbol);
      if (!quote?.tradableForSignals) {
        const blocked = { ...signal, executable: false, label: 'BLOCKED: QUOTE NOT FRESH', quoteQuality: quote?.dataQuality || 'MISSING', rejectionReasons: [`Kotak quote is missing or not fresh (${quote?.dataQuality || 'MISSING'}).`] };
        blockedByQuote.push(blocked);
        return blocked;
      }
      const direction = signal.side === 'LONG' ? 1 : -1;
      const atrDistance = Math.abs(signal.entryReference - signal.stopLossReference);
      const entry = quote.ltp;
      const targetRiskReward = Number(tradingSettings.targetRiskReward || tradingSettings.minimumRiskReward || 1.5);
      return { ...signal, orderSide: direction > 0 ? 'BUY' : 'SELL', entryReference: entry, stopLossReference: Number((entry - direction * atrDistance).toFixed(2)), targetReference: Number((entry + direction * atrDistance * targetRiskReward).toFixed(2)), riskReward: targetRiskReward, priceLevelSource: 'LIVE_QUOTE', quoteTimestamp: quote.sourceTimestamp, quoteQuality: quote.dataQuality, executable: true };
    });
    const rejected = [
      ...output.filter(item => !item.executable || item.score < Number(tradingSettings.minSignalScore) || Number(item.entryQualityScore || 0) < 60 || (item.side === 'LONG' ? tradingSettings.allowLong === false : tradingSettings.allowShort === false) || (item.volumeRatio == null || item.volumeRatio < Number(tradingSettings.minVolumeMultiplier)) || !marketRegimeAllows(marketRegime, item.side, item.score, tradingSettings.minSignalScore)).map(item => ({ ...item, rejectionReasons: [
        ...(item.rejectionReasons || []),
        !item.executable && !item.rejectionReasons?.length ? item.label : null,
        item.indicators && item.score < Number(tradingSettings.minSignalScore) ? `Score ${item.score} is below minimum ${tradingSettings.minSignalScore}.` : null,
        item.technicalAnalysis && Number(item.entryQualityScore || 0) < 60 ? `Entry quality ${item.entryQualityScore}/100 is below minimum 60.` : null,
        item.timeframeReady === false ? '15-minute or 1-hour confirmation history is insufficient.' : null,
        item.side === 'LONG' && tradingSettings.allowLong === false ? 'Long entries are disabled.' : null,
        item.side === 'SHORT' && tradingSettings.allowShort === false ? 'Short entries are disabled.' : null,
        marketRegime.status !== 'AVAILABLE' ? `NIFTY 50 market regime unavailable; fail-closed: no entries allowed. ${marketRegime.error || ''}` : !marketRegimeAllows(marketRegime, item.side, item.score, tradingSettings.minSignalScore) ? (marketRegime.regime === 'SIDEWAYS' ? 'NIFTY 50 sideways: stock score must be at least max(90, configured minimum + 10).' : `Stock direction ${item.side} conflicts with NIFTY 50 ${marketRegime.regime} regime.`) : null,
        item.indicators && item.volumeRatio == null ? 'Relative volume unavailable: 20 prior completed candles are required.' : item.indicators && item.volumeRatio < Number(tradingSettings.minVolumeMultiplier) ? `Volume ratio ${item.volumeRatio}× is below minimum ${tradingSettings.minVolumeMultiplier}×.` : null
      ].filter(Boolean) })),
      ...blockedByQuote
    ];
    const rejectedBySymbol = new Map(rejected.map(item => [item.symbol, item]));
    const qualifiedBySymbol = new Map(signals.filter(item => item.executable).map(item => [item.symbol, item]));
    const scanned = output.map(item => {
      const instrument = instruments.find(entry => entry.symbol === item.symbol);
      const quote = quotes.find(entry => entry.instrumentToken === instrument?.neoSymbol.split('|')[1] || entry.symbol === item.symbol) || null;
      const qualified = qualifiedBySymbol.get(item.symbol);
      const marketAllowed = marketRegimeAllows(marketRegime, item.side, item.score, tradingSettings.minSignalScore);
      const rejectedItem = rejectedBySymbol.get(item.symbol);
      const quoteReason = !quote?.tradableForSignals ? `Quote ${quote?.dataQuality || 'UNAVAILABLE'}; ${quoteError ? `Kotak quote request failed: ${quoteError}` : 'quote is not eligible for signal execution.'}` : null;
      const technicalPassed = Boolean(item.timeframeReady && item.side !== 'NEUTRAL' && item.technicalAnalysis?.entryQuality?.extensionOk !== false && item.technicalAnalysis?.entryQuality?.divergenceConflict !== true);
      const scorePassed = Number(item.score || 0) >= minSignalScore;
      const entryQualityPassed = Number(item.entryQualityScore || 0) >= 60;
      const volumePassed = item.volumeRatio != null && Number(item.volumeRatio) >= Number(tradingSettings.minVolumeMultiplier);
      const directionEnabled = item.side === 'LONG' ? tradingSettings.allowLong !== false : item.side === 'SHORT' ? tradingSettings.allowShort !== false : false;
      const marketGateApplicable = item.side === 'LONG' || item.side === 'SHORT';
      const marketGatePassed = !marketGateApplicable ? false : marketAllowed;
      const quotePassed = Boolean(quote?.tradableForSignals);
      const rejectionReasons = [...new Set([...(rejectedItem?.rejectionReasons || []), ...(quoteReason && !rejectedItem?.rejectionReasons?.some(reason => reason.toLowerCase().includes('quote')) ? [quoteReason] : [])])];
      const rejectionCategories = [
        ...(!technicalPassed ? ['TECHNICAL_SETUP'] : []),
        ...(!scorePassed ? ['MINIMUM_SCORE'] : []),
        ...(technicalPassed && !entryQualityPassed ? ['ENTRY_QUALITY'] : []),
        ...(item.timeframeReady === false ? ['TIMEFRAME_CONFIRMATION'] : []),
        ...(item.side === 'LONG' && tradingSettings.allowLong === false || item.side === 'SHORT' && tradingSettings.allowShort === false ? ['DIRECTION_DISABLED'] : []),
        ...(marketGateApplicable && !marketGatePassed ? ['MARKET_REGIME'] : []),
        ...(!volumePassed ? ['RELATIVE_VOLUME'] : []),
        ...(!quotePassed ? ['FRESH_QUOTE'] : [])
      ];
      return {
        ...item,
        scanStatus: qualified ? 'QUALIFIED' : item.dataError ? 'DATA_UNAVAILABLE' : (!item.timeframeReady || item.label === 'INSUFFICIENT VALIDATED CANDLES') ? 'INSUFFICIENT_DATA' : 'REJECTED',
        marketRegime: marketRegime.regime, marketRegimeAllowed: marketAllowed,
        marketRegimeReason: marketRegime.status !== 'AVAILABLE' ? `BLOCKED: NIFTY 50 regime unavailable (${marketRegime.error || marketRegime.status || 'no validated index data'}); entries fail closed.` : !marketGateApplicable ? `BLOCKED: no directional ${item.side || 'signal'} setup is available for market confirmation.` : !marketAllowed ? (marketRegime.regime === 'SIDEWAYS' ? `BLOCKED: NIFTY 50 is SIDEWAYS; this setup needs a score of at least ${Math.max(90, minSignalScore + 10)} (current ${item.score}/100).` : `BLOCKED: ${item.side} stock setup conflicts with NIFTY 50 ${marketRegime.regime} regime.`) : `PASS: ${item.side} setup aligns with NIFTY 50 ${marketRegime.regime} regime.`,
        qualification: { technicalPassed, scorePassed, minimumScore: minSignalScore, entryQualityPassed, entryQualityScore: item.entryQualityScore ?? null, volumePassed, volumeRatio: item.volumeRatio ?? null, minimumVolumeRatio: Number(tradingSettings.minVolumeMultiplier), directionEnabled, marketGateApplicable, marketGatePassed, quotePassed, quoteQuality: quote?.dataQuality || 'MISSING', rejectionCategories },
        orderSide: qualified?.orderSide || null,
        // Show indicative levels for rejected rows too; only QUALIFIED rows are executable.
        // Anchor to a fresh quote when available, otherwise use the last completed candle close.
        entryReference: qualified?.entryReference ?? (item.side !== 'NEUTRAL' ? (quote?.tradableForSignals ? quote.ltp : item.entryReference ?? null) : null),
        stopLossReference: qualified?.stopLossReference ?? (item.side !== 'NEUTRAL' && item.entryReference != null && item.stopLossReference != null ? Number(((quote?.tradableForSignals ? quote.ltp : item.entryReference) - (item.side === 'LONG' ? 1 : -1) * Math.abs(item.entryReference - item.stopLossReference)).toFixed(2)) : null),
        targetReference: qualified?.targetReference ?? (item.side !== 'NEUTRAL' && item.entryReference != null && item.stopLossReference != null ? Number(((quote?.tradableForSignals ? quote.ltp : item.entryReference) + (item.side === 'LONG' ? 1 : -1) * Math.abs(item.entryReference - item.stopLossReference) * Number(tradingSettings.targetRiskReward || tradingSettings.minimumRiskReward || 1.5)).toFixed(2)) : null),
        riskReward: qualified?.riskReward ?? Number(tradingSettings.targetRiskReward || tradingSettings.minimumRiskReward || 1.5),
        priceLevelSource: qualified ? 'LIVE_QUOTE' : quote?.tradableForSignals ? 'LIVE_QUOTE_INDICATIVE' : 'LAST_COMPLETED_CANDLE_INDICATIVE',
        rejectionCategories,
        rejectionReasons,
        quote: quote ? {
          ltp: quote.ltp, change: quote.change, changePercent: quote.changePercent,
          volume: quote.volume, sourceTimestamp: quote.sourceTimestamp,
          dataQuality: quote.dataQuality, tradableForSignals: quote.tradableForSignals
        } : null
      };
    });
    const generatedAt = new Date().toISOString();
    const auditSnapshot = {
      id: crypto.randomUUID(), generatedAt, mode: 'PAPER', engineVersion: TECHNICAL_ENGINE_VERSION,
      universe: requestedUniverse, timeframes: TECHNICAL_TIMEFRAMES, minScore: minSignalScore,
      marketRegime: { status: marketRegime.status, regime: marketRegime.regime, score: marketRegime.score },
      scanned: scanned.map(item => ({
        symbol: item.symbol, side: item.side, score: item.score, entryQualityScore: item.entryQualityScore,
        scanStatus: item.scanStatus, rejectionReasons: item.rejectionReasons,
        technicalAnalysis: item.technicalAnalysis, quoteQuality: item.quote?.dataQuality || null
      }))
    };
    const snapshots = readArrayPayload(await readJson('technical-snapshots.json', []), 'technical-snapshots.json');
    snapshots.unshift(auditSnapshot);
    await writeJson('technical-snapshots.json', snapshots.slice(0, 250));
    const audit = readArrayPayload(await readJson('signal-audit.json', []), 'signal-audit.json');
    for (const item of auditSnapshot.scanned) audit.unshift({ snapshotId: auditSnapshot.id, generatedAt, universe: requestedUniverse, ...item });
    await writeJson('signal-audit.json', audit.slice(0, 5000));
    res.json({ provider: 'KOTAK_NEO', universe: requestedUniverse, timeframe: '5min', timeframes: TECHNICAL_TIMEFRAMES, technicalEngine: { version: TECHNICAL_ENGINE_VERSION, mode: 'PAPER', minScore: minSignalScore }, marketRegime, generatedAt, quoteError, historicalData: loadHistoricalCandles.getStats(), counts: { total: scanned.length, qualified: scanned.filter(item => item.scanStatus === 'QUALIFIED').length, dataUnavailable: scanned.filter(item => item.scanStatus === 'DATA_UNAVAILABLE').length, insufficientData: scanned.filter(item => item.scanStatus === 'INSUFFICIENT_DATA').length, rejected: scanned.filter(item => item.scanStatus === 'REJECTED').length }, count: signals.filter(item => item.executable).length, scannedCount: scanned.length, scanned, signals: signals.filter(item => item.executable).sort((a,b) => b.score-a.score), rejected, failures });
  } catch (e) { next(e); }
});
app.get('/api/signals/history', async (req, res, next) => {
  try {
    const requested = Number(req.query.limit || 25);
    const limit = Number.isFinite(requested) ? Math.max(1, Math.min(100, Math.floor(requested))) : 25;
    const snapshots = readArrayPayload(await readJson('technical-snapshots.json', []), 'technical-snapshots.json');
    res.json({ count: snapshots.length, snapshots: snapshots.slice(0, limit) });
  } catch (error) { next(error); }
});
app.post('/api/trading/universes/refresh', async (_req, res, next) => {
  try {
    const master = await refreshKotakNseMaster();
    const universes = await refreshNiftyUniverses();
    res.json({ master, universes, message: 'Official NIFTY constituent lists downloaded and mapped to Kotak Neo scrips.' });
  } catch (e) { next(e); }
});
app.get('/api/trading/config', async (_req, res, next) => {
  try {
    const instruments = getConfiguredInstruments();
    const session = await readJson('trading-session.json', { running: false, mode: 'PAPER', universe: 'NIFTY50', stopLossPct: 1 });
    const strategySettings = normalizeStrategySettings(await readJson('strategy-settings.json', DEFAULT_STRATEGY_SETTINGS));
    const runnerStatus = await readJson('runner-status.json', { reason: 'Runner has not completed a scan yet.' });
    const tradingSettings = { ...DEFAULT_RISK_SETTINGS, ...(await readJson('settings.json', {})) };
    const counts = {
      NIFTY50: instruments.filter(item => item.universes.includes('NIFTY50')).length,
      NIFTY100: instruments.filter(item => item.universes.includes('NIFTY100')).length,
      CUSTOM: instruments.filter(item => item.universe === 'CUSTOM').length
    };
    res.json({ session, universes: [
      { id: 'NIFTY50', label: 'NIFTY 50', count: counts.NIFTY50, available: counts.NIFTY50 > 0 },
      { id: 'NIFTY100', label: 'NIFTY 100', count: counts.NIFTY100, available: counts.NIFTY100 > 0 },
      { id: 'CUSTOM', label: 'Custom watchlist', count: counts.CUSTOM, available: counts.CUSTOM > 0 }
    ], live: liveTradingStatus(), autoExecutionConfigured: process.env.KOTAK_NEO_AUTO_EXECUTION === 'true', strategySettings, strategyOptions: STRATEGY_KEYS, technicalEngine: { version: TECHNICAL_ENGINE_VERSION, mode: 'PAPER', timeframes: TECHNICAL_TIMEFRAMES, minScore: tradingSettings.minSignalScore, entryQualityFloor: 60 }, runnerStatus, tradingSettings });
  } catch (e) { next(e); }
});

app.patch('/api/trading/strategies', async (req, res, next) => {
  try {
    const current = normalizeStrategySettings(await readJson('strategy-settings.json', DEFAULT_STRATEGY_SETTINGS));
    const updates = req.body?.strategies;
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) return res.status(400).json({ error: 'Provide a strategies object with boolean values.' });
    for (const [key, value] of Object.entries(updates)) {
      if (!STRATEGY_KEYS.includes(key) || typeof value !== 'boolean') return res.status(400).json({ error: `Invalid strategy setting: ${key}.` });
      current[key] = value;
    }
    const saved = await writeJson('strategy-settings.json', current);
    res.json({ strategySettings: saved, message: 'Strategy preferences saved. The next signal scan and automated entry cycle will use these settings.' });
  } catch (e) { next(e); }
});

app.post('/api/trading/session/start', async (req, res, next) => {
  try {
    const mode = String(req.body?.mode || 'PAPER').toUpperCase();
    const universe = String(req.body?.universe || 'NIFTY50').toUpperCase();
    const stopLossPct = Number(req.body?.stopLossPct);
    if (!['PAPER', 'LIVE'].includes(mode)) return res.status(400).json({ error: 'Mode must be PAPER or LIVE.' });
    if (!['NIFTY50', 'NIFTY100', 'CUSTOM'].includes(universe)) return res.status(400).json({ error: 'Choose a supported universe.' });
    if (!Number.isFinite(stopLossPct) || stopLossPct < 0.1 || stopLossPct > 5) return res.status(400).json({ error: 'Stop-loss percentage must be between 0.1% and 5%.' });
    const matching = getConfiguredInstruments().filter(item => universe === 'CUSTOM' ? item.universe === 'CUSTOM' : item.universes.includes(universe));
    if (!matching.length) return res.status(409).json({ error: `No instruments are configured for ${universe}. Refresh the Kotak scrip master and map constituents in KOTAK_NEO_INSTRUMENTS first.` });
    if (mode === 'LIVE') {
      if (process.env.KOTAK_NEO_AUTO_EXECUTION !== 'true') return res.status(403).json({ error: 'Live automation is disabled on the server. Set KOTAK_NEO_AUTO_EXECUTION=true only after validating paper trading.' });
      requireLiveTradingArmed();
    }
    const session = { running: true, mode, universe, stopLossPct, instrumentCount: matching.length, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await writeJson('trading-session.json', session);
    res.status(201).json({ session, message: mode === 'PAPER' ? 'Paper strategy started. Orders are simulated; Kotak quotes are used for prices.' : 'Live strategy started. Kotak MIS orders may be submitted when qualified signals occur.' });
  } catch (e) { next(e); }
});
app.post('/api/trading/session/stop', async (_req, res, next) => {
  try {
    const current = await readJson('trading-session.json', { running: false });
    const session = { ...current, running: false, stoppedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await writeJson('trading-session.json', session);
    disarmLiveTrading();
    res.json({ session, message: 'Strategy stopped. Existing live positions and protective orders are not automatically closed or cancelled.' });
  } catch (e) { next(e); }
});

app.get('/api/settings', async (_req, res, next) => { try { res.json({ ...DEFAULT_RISK_SETTINGS, ...(await readJson('settings.json', {})) }); } catch (e) { next(e); } });
app.put('/api/settings', async (req, res, next) => {
  try {
    const current = { ...DEFAULT_RISK_SETTINGS, ...(await readJson('settings.json', {})) };
    const { liveTradingEnabled, mode, universe, stopLossPct, ...safeUpdates } = req.body || {};
    const allowed = Object.keys(DEFAULT_RISK_SETTINGS);
    for (const [key, value] of Object.entries(safeUpdates)) {
      if (!allowed.includes(key)) return res.status(400).json({ error: `Unknown trading parameter: ${key}.` });
      if (['allowLong', 'allowShort'].includes(key)) { if (typeof value !== 'boolean') return res.status(400).json({ error: `${key} must be boolean.` }); }
      else if (!Number.isFinite(Number(value))) return res.status(400).json({ error: `${key} must be numeric.` });
    }
    const nextSettings = { ...current, ...safeUpdates, liveTradingEnabled: false, mode: 'paper' };
    const bounds = { capital: [1000, 100000000], riskPerTradePct: [0.1, 2], maxDailyLossPct: [0.1, 10], maxTradesPerDay: [1, 20], maxConcurrentPositions: [1, 10], minimumRiskReward: [1, 5], minSignalScore: [50, 100], minVolumeMultiplier: [0, 10], targetRiskReward: [1, 5], cooldownMinutes: [0, 240], maxConsecutiveLosses: [1, 10] };
    for (const [key, [min, max]] of Object.entries(bounds)) { const value = Number(nextSettings[key]); if (!Number.isFinite(value) || value < min || value > max) return res.status(400).json({ error: `${key} must be between ${min} and ${max}.` }); nextSettings[key] = value; }
    res.json(await writeJson('settings.json', nextSettings));
  } catch (e) { next(e); }
});
app.get('/api/trades', async (_req, res, next) => { try { res.json(await readJson('trades.json', [])); } catch (e) { next(e); } });
app.post('/api/paper/orders', async (req, res, next) => {
  try {
    const requested = req.body || {};
    const symbol = String(requested.symbol || '').trim().toUpperCase();
    const instrument = getConfiguredInstruments().find(item => item.symbol === symbol);
    if (!instrument) return res.status(400).json({ error: 'Choose an instrument configured from the Kotak scrip master.' });
    const quoteResponse = await getKotakQuotes([instrument.neoSymbol], 'all');
    const quoteRows = extractKotakQuoteRows(quoteResponse);
    if (!quoteRows.length) return res.status(409).json({ error: 'Kotak Neo returned no quote. Paper order was not created.' });
    const quote = normalizeKotakQuote(quoteRows[0]);
    if (!quote.tradableForSignals) return res.status(409).json({ error: 'Paper order blocked: current Kotak quote is stale or invalid.', dataQuality: quote.dataQuality });
    const order = { ...requested, symbol, entry: quote.ltp };
    const settings = await readJson('settings.json', {});
    const trades = await readJson('trades.json', []);
    const openTrades = trades.filter(t => t.status === 'OPEN');
    const risk = validatePaperOrder(order, settings, trades, openTrades);
    if (!risk.valid) return res.status(400).json({ error: 'Order rejected by risk controls.', risk });
    const now = new Date().toISOString();
    const trade = { id: crypto.randomUUID(), symbol: String(order.symbol || '').toUpperCase(), side: order.side, entry: Number(order.entry), stopLoss: Number(order.stopLoss), target: Number(order.target), quantity: risk.quantity, riskReward: risk.riskReward, riskBudget: risk.riskBudget, status: 'OPEN', mode: 'PAPER', entrySource: 'KOTAK_NEO', quoteTimestamp: quote.sourceTimestamp, createdAt: now, updatedAt: now, pnl: 0 };
    if (!trade.symbol) return res.status(400).json({ error: 'Symbol is required.' });
    const orders = await readJson('orders.json', []);
    trades.unshift(trade);
    orders.unshift({ id: crypto.randomUUID(), tradeId: trade.id, symbol: trade.symbol, side: trade.side, type: 'PAPER_MARKET', status: 'SIMULATED_FILLED', quantity: trade.quantity, price: trade.entry, createdAt: now });
    await writeJson('trades.json', trades);
    await writeJson('orders.json', orders);
    res.status(201).json({ trade, risk });
  } catch (e) { next(e); }
});

async function markToMarketPaperTrades({ tradeIds = null, forceExit = false, exitReason = 'MANUAL_EXIT' } = {}) {
  const trades = await readJson('trades.json', []);
  const requestedIds = tradeIds ? new Set(tradeIds) : null;
  const openTrades = trades.filter(t => t.status === 'OPEN' && (!requestedIds || requestedIds.has(t.id)));
  if (!openTrades.length) return { checked: 0, closed: [], skipped: [], mode: 'PAPER' };
  const configured = getConfiguredInstruments();
  const symbols = new Map(configured.map(item => [item.symbol, item]));
  const needed = [...new Set(openTrades.map(item => item.symbol))].map(symbol => symbols.get(symbol)).filter(Boolean);
  const receivedAt = new Date().toISOString();
  const quoteBySymbol = new Map();
  let quoteFetchError = null;
  if (needed.length) {
    try {
      const response = await getKotakQuotes(needed.map(item => item.neoSymbol), 'all');
      const quotes = extractKotakQuoteRows(response).map(row => normalizeKotakQuote(row, receivedAt));
      for (const item of needed) {
        const quote = quotes.find(q => q.instrumentToken === item.neoSymbol.split('|')[1] || q.symbol === item.symbol);
        quoteBySymbol.set(item.symbol, quote);
      }
    } catch (error) {
      quoteFetchError = error?.message || 'Kotak quote request failed.';
    }
  } else if (!forceExit) {
    return { checked: openTrades.length, closed: [], skipped: openTrades.map(t => ({ id: t.id, symbol: t.symbol, reason: 'No configured Kotak instrument mapping.' })), warning: 'Open paper trades have no matching configured Kotak instruments.' };
  }
  const closed = [], skipped = [];
  for (const trade of openTrades) {
    const quote = quoteBySymbol.get(trade.symbol);
    const usableQuotePrice = Number(quote?.ltp);
    const hasQuotePrice = Number.isFinite(usableQuotePrice) && usableQuotePrice > 0;
    if (!forceExit && !quote?.tradableForSignals) {
      skipped.push({ id: trade.id, symbol: trade.symbol, reason: quoteFetchError || 'Fresh verified Kotak quote unavailable; position remains open for automatic stop/target monitoring.' });
      continue;
    }
    if (!forceExit && hasQuotePrice) {
      const hitStop = trade.side === 'BUY' ? usableQuotePrice <= trade.stopLoss : usableQuotePrice >= trade.stopLoss;
      const hitTarget = trade.side === 'BUY' ? usableQuotePrice >= trade.target : usableQuotePrice <= trade.target;
      if (!hitStop && !hitTarget) {
        trade.unrealizedPnl = Number(((trade.side === 'BUY' ? usableQuotePrice - trade.entry : trade.entry - usableQuotePrice) * trade.quantity).toFixed(2));
        trade.markPrice = usableQuotePrice;
        trade.markedAt = receivedAt;
        continue;
      }
      trade.exit = usableQuotePrice;
      trade.exitReason = hitStop ? 'STOP_LOSS' : 'TARGET';
      trade.exitSource = 'KOTAK_NEO';
      trade.exitPriceQuality = quote.tradableForSignals ? 'VERIFIED' : 'UNVERIFIED';
      trade.exitQuoteTimestamp = quote.sourceTimestamp || receivedAt;
    } else if (forceExit) {
      // Paper exits are ledger simulations, not broker orders. Never leave a
      // manually closed paper position open just because Kotak is unavailable.
      if (hasQuotePrice) {
        trade.exit = usableQuotePrice;
        trade.exitSource = 'KOTAK_NEO';
        trade.exitPriceQuality = quote.tradableForSignals ? 'VERIFIED' : 'STALE_OR_UNVERIFIED';
        trade.exitQuoteTimestamp = quote.sourceTimestamp || receivedAt;
      } else {
        const fallback = [trade.markPrice, trade.lastPrice, trade.ltp, trade.entry].map(Number).find(value => Number.isFinite(value) && value > 0);
        trade.exit = fallback;
        trade.exitSource = Number.isFinite(Number(trade.markPrice)) && Number(trade.markPrice) > 0 ? 'LAST_RECORDED_MARK' : 'ENTRY_PRICE_FALLBACK';
        trade.exitPriceQuality = 'FALLBACK_ESTIMATE';
        trade.exitQuoteTimestamp = trade.markedAt || trade.quoteTimestamp || trade.createdAt || null;
        trade.exitPriceWarning = quoteFetchError || 'No usable Kotak quote; fallback price used for paper-ledger closure.';
      }
      trade.exitReason = exitReason;
    } else {
      continue;
    }
    trade.pnl = Number(((trade.side === 'BUY' ? trade.exit - trade.entry : trade.entry - trade.exit) * trade.quantity).toFixed(2));
    trade.pnlPercent = Number((trade.pnl / (trade.entry * trade.quantity) * 100).toFixed(2));
    trade.status = 'CLOSED';
    trade.closedAt = receivedAt;
    trade.updatedAt = receivedAt;
    closed.push(trade);
  }
  await writeJson('trades.json', trades);
  if (closed.length) {
    const orders = await readJson('orders.json', []);
    for (const trade of closed) orders.unshift({ id: crypto.randomUUID(), tradeId: trade.id, symbol: trade.symbol, side: trade.side === 'BUY' ? 'SELL' : 'BUY', type: 'PAPER_EXIT', status: 'SIMULATED_FILLED', quantity: trade.quantity, price: trade.exit, reason: trade.exitReason, priceQuality: trade.exitPriceQuality, priceSource: trade.exitSource, createdAt: receivedAt });
    await writeJson('orders.json', orders);
  }
  return { checked: openTrades.length, closed, skipped, mode: 'PAPER', provider: 'KOTAK_NEO', quoteFetchError, timestamp: receivedAt };
}

app.post('/api/paper/monitor', async (_req, res, next) => {
  try { res.json(await markToMarketPaperTrades()); } catch (e) { next(e); }
});

app.post('/api/paper/trades/:id/close', async (req, res, next) => {
  try {
    const result = await markToMarketPaperTrades({ tradeIds: [req.params.id], forceExit: true, exitReason: 'MANUAL_EXIT' });
    if (!result.checked) return res.status(404).json({ error: 'Open paper trade not found.' });
    if (!result.closed.length) return res.status(409).json({ error: result.skipped[0]?.reason || 'Trade could not be exited at a verified market quote.', skipped: result.skipped });
    res.json({ trade: result.closed[0], result });
  } catch (e) { next(e); }
});

app.post('/api/paper/trades/close-all', async (_req, res, next) => {
  try {
    const result = await markToMarketPaperTrades({ forceExit: true, exitReason: 'MANUAL_EXIT_ALL' });
    res.json(result);
  } catch (e) { next(e); }
});

app.use((err, _req, res, _next) => {
  const message = err?.name === 'AbortError' ? 'Kotak Neo request timed out.' : err?.message || 'Internal server error.';
  console.error('[api-error]', message);
  res.status(502).json({ error: message, provider: 'KOTAK_NEO' });
});
async function executePaperSignalCycle(session) {
  const local = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const minutes = local.getHours() * 60 + local.getMinutes();
  if (local.getDay() === 0 || local.getDay() === 6 || minutes < 9 * 60 + 20 || minutes >= 15 * 60) return { skipped: true, reason: 'Outside the strategy entry window (09:20–15:00 IST).', candidates: 0 };
  const instruments = getConfiguredInstruments().filter(item => session.universe === 'CUSTOM' ? item.universe === 'CUSTOM' : item.universes.includes(session.universe));
  if (!instruments.length) throw new Error(`No configured stocks are available for ${session.universe}.`);
  const payload = { signals: [], rejected: [], scanned: [], failures: [], generatedAt: new Date().toISOString(), marketRegime: null };
  const completedStocks = [];
  const publishProgress = async (current, activeSymbol, status = 'RUNNING') => {
    await writeJson('runner-status.json', {
      checkedAt: new Date().toISOString(), mode: 'PAPER', scanStatus: status,
      progress: { current, total: instruments.length, percent: Math.round(current / instruments.length * 100), activeSymbol: activeSymbol || null },
      activeSymbol: activeSymbol || null, completedCount: completedStocks.length, completedStocks: [...completedStocks],
      candidates: payload.signals.length, reason: activeSymbol ? `Scanning ${activeSymbol} (${current}/${instruments.length})…` : 'Preparing paper-trading scan…'
    });
  };
  await publishProgress(0, instruments[0].symbol);
  for (let index = 0; index < instruments.length; index += 1) {
    const instrument = instruments[index];
    await publishProgress(index, instrument.symbol);
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/api/signals?universe=${encodeURIComponent(session.universe)}&symbol=${encodeURIComponent(instrument.symbol)}`);
      if (!response.ok) throw new Error(`Signal scan failed with HTTP ${response.status}.`);
      const result = await response.json();
      payload.signals.push(...(result.signals || []));
      payload.rejected.push(...(result.rejected || []));
      payload.scanned.push(...(result.scanned || []));
      payload.failures.push(...(result.failures || []));
      payload.marketRegime = result.marketRegime || payload.marketRegime;
      payload.generatedAt = result.generatedAt || payload.generatedAt;
      const row = result.scanned?.[0];
      if (row) completedStocks.push({ symbol: row.symbol, side: row.side, score: row.score, executable: Boolean(row.executable), scanStatus: row.scanStatus || (row.executable ? 'ELIGIBLE' : 'REJECTED'), label: row.label, rejectionReasons: row.rejectionReasons || [], reasons: row.reasons || [], dataError: row.dataError || null });
      else {
        const failure = result.failures?.[0];
        completedStocks.push({ symbol: instrument.symbol, side: 'NEUTRAL', score: 0, executable: false, scanStatus: 'DATA_UNAVAILABLE', label: 'DATA UNAVAILABLE', dataError: failure?.error || 'No scan result returned.', rejectionReasons: [failure?.error || 'No scan result returned.'] });
      }
    } catch (error) {
      const failed = { symbol: instrument.symbol, side: 'NEUTRAL', score: 0, executable: false, scanStatus: 'DATA_UNAVAILABLE', label: 'DATA UNAVAILABLE', dataError: error.message, rejectionReasons: [error.message] };
      completedStocks.push(failed);
      payload.failures.push({ symbol: instrument.symbol, error: error.message });
      payload.scanned.push(failed);
    }
    await publishProgress(index + 1, index + 1 < instruments.length ? instruments[index + 1].symbol : null, index + 1 === instruments.length ? 'PROCESSING' : 'RUNNING');
  }
  payload.signals.sort((a, b) => b.score - a.score);
  payload.scanned = completedStocks;
  payload.rejected = [...payload.rejected, ...completedStocks.filter(item => !item.executable)];

  const candidates = (payload.signals || []).filter(item => item.executable).sort((a, b) => b.score - a.score);
  const rejections = [];
  if (!candidates.length) {
    const topRejected = (payload.rejected || []).slice(0, 5).map(item => `${item.symbol}: ${(item.rejectionReasons || [item.label || 'below signal requirements']).join(' ')}`);
    return { created: null, candidates: 0, rejectedCount: (payload.rejected || []).length, failures: payload.failures || [], completedStocks, completedCount: completedStocks.length, scanStatus: 'COMPLETED', progress: { current: instruments.length, total: instruments.length, percent: 100, activeSymbol: null }, reason: topRejected.length ? `No qualifying signals. ${topRejected.join('; ')}` : (payload.failures?.length ? `Market data failures: ${payload.failures.slice(0, 3).map(item => `${item.symbol}: ${item.error}`).join('; ')}` : 'No signals passed the technical, volume and quote filters.'), generatedAt: payload.generatedAt };
  }
  const [storedSettings, trades, orders] = await Promise.all([
    readJson('settings.json', {}), readJson('trades.json', []), readJson('orders.json', [])
  ]);
  const settings = { ...DEFAULT_RISK_SETTINGS, ...storedSettings };
  const openTrades = trades.filter(item => item.status === 'OPEN');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const todayTrades = trades.filter(item => item.createdAt && new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(item.createdAt)) === today);
  if (todayTrades.length >= Number(settings.maxTradesPerDay) || openTrades.length >= Number(settings.maxConcurrentPositions)) return { skipped: true, completedStocks, completedCount: completedStocks.length, scanStatus: 'COMPLETED', progress: { current: instruments.length, total: instruments.length, percent: 100, activeSymbol: null }, reason: `Risk limit reached: ${todayTrades.length}/${settings.maxTradesPerDay} daily trades, ${openTrades.length}/${settings.maxConcurrentPositions} open positions.` };
  let created = null;
  for (const signal of candidates) {
    if (openTrades.some(item => item.symbol === signal.symbol)) { rejections.push(`${signal.symbol}: already has an open position.`); continue; }
    if (todayTrades.some(item => item.symbol === signal.symbol)) { rejections.push(`${signal.symbol}: already traded today.`); continue; }
    const cooldownMs = Number(settings.cooldownMinutes || 0) * 60000;
    const recentTrade = trades.find(item => item.symbol === signal.symbol && Date.now() - Date.parse(item.createdAt || 0) < cooldownMs);
    if (recentTrade) { rejections.push(`${signal.symbol}: cooldown active for ${settings.cooldownMinutes} minutes.`); continue; }
    const entry = Number(signal.entryReference);
    const direction = signal.orderSide === 'BUY' ? 1 : -1;
    const distance = entry * Number(session.stopLossPct) / 100;
    // Use the technical engine's ATR-derived levels, not a fixed percentage stop.
    const stopLoss = Number(signal.stopLossReference);
    const target = Number(signal.targetReference);
    const risk = validatePaperOrder({ symbol: signal.symbol, side: signal.orderSide, entry, stopLoss, target }, settings, trades, openTrades);
    if (!risk.valid) { rejections.push(`${signal.symbol}: ${risk.errors.join(' ')}`); continue; }
    const now = new Date().toISOString();
    created = { id: crypto.randomUUID(), symbol: signal.symbol, side: signal.orderSide, entry, stopLoss, target, quantity: risk.quantity, riskReward: risk.riskReward, riskBudget: risk.riskBudget, status: 'OPEN', mode: 'PAPER', entrySource: 'KOTAK_NEO', quoteTimestamp: signal.quoteTimestamp, signalScore: signal.score, signalEntryQualityScore: signal.entryQualityScore ?? null, signalEngineVersion: signal.technicalAnalysis?.engineVersion || TECHNICAL_ENGINE_VERSION, signalTechnicalAnalysis: signal.technicalAnalysis || null, signalSide: signal.side, signalLabel: signal.label || 'TECHNICAL SIGNAL', signalReasons: signal.reasons || [], signalIndicators: signal.indicators ? { rsi14: signal.indicators.rsi14 ?? null, adx14: signal.indicators.adx14 ?? null, atr14: signal.indicators.atr14 ?? null, ema20: signal.indicators.ema?.[20] ?? null, ema50: signal.indicators.ema?.[50] ?? null, vwap: signal.indicators.vwap ?? null, macdHistogram: signal.indicators.macd?.histogram ?? null } : null, signalVolumeRatio: signal.volumeRatio ?? null, signalCandleCount: signal.candleCount ?? null, signalGeneratedAt: payload.generatedAt || null, signalTimeframe: signal.timeframe || '5min', signalDataSource: signal.dataSource || 'KOTAK_NEO_HISTORICAL', createdAt: now, updatedAt: now, pnl: 0 };
    trades.unshift(created);
    orders.unshift({ id: crypto.randomUUID(), tradeId: created.id, symbol: created.symbol, side: created.side, type: 'PAPER_SIGNAL_ENTRY', status: 'SIMULATED_FILLED', quantity: created.quantity, price: entry, stopLoss, target, signalScore: signal.score, signalEntryQualityScore: signal.entryQualityScore ?? null, signalEngineVersion: signal.technicalAnalysis?.engineVersion || TECHNICAL_ENGINE_VERSION, createdAt: now });
    await writeJson('trades.json', trades);
    await writeJson('orders.json', orders);
    break;
  }
  return { created, candidates: candidates.length, rejectedCount: (payload.rejected || []).length, generatedAt: payload.generatedAt, completedStocks, completedCount: completedStocks.length, scanStatus: 'COMPLETED', progress: { current: instruments.length, total: instruments.length, percent: 100, activeSymbol: null }, reason: created ? `Paper order simulated and filled for ${created.symbol}.` : (rejections[0] || 'No candidate passed final risk checks.'), rejections };
}

let runnerBusy = false;
let lastPaperSquareOffDate = '';
setInterval(async () => {
  if (runnerBusy) return;
  runnerBusy = true;
  try {
    const session = await readJson('trading-session.json', { running: false });
    const istDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const istClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    if (istClock >= '15:40' && lastPaperSquareOffDate !== istDate) {
      const squareOff = await markToMarketPaperTrades({ forceExit: true, exitReason: 'AUTO_SQUARE_OFF_15_40' });
      const remaining = (await readJson('trades.json', [])).filter(t => t.status === 'OPEN');
      console.log('[paper-square-off] ' + istDate + ' closed ' + squareOff.closed.length + ', remaining ' + remaining.length + ', skipped ' + squareOff.skipped.length);
      if (!remaining.length) lastPaperSquareOffDate = istDate;
    }
    // Reconcile live fills every minute, independently of the five-minute signal scan cadence.
    if (session.mode === 'LIVE' && liveTradingStatus().armed) {
      try {
        const reconciliation = await fetch(`http://127.0.0.1:${PORT}/api/live/reconcile`, { method: 'POST' });
        if (!reconciliation.ok) console.error('[live-reconcile] HTTP', reconciliation.status);
      } catch (error) { console.error('[live-reconcile]', error.message); }
    }
    if (!session.running || Date.now() - lastAutomaticCycleAt < 5 * 60 * 1000) return;
    lastAutomaticCycleAt = Date.now();
    if (session.mode === 'PAPER') {
      const result = await executePaperSignalCycle(session);
      await fetch(`http://127.0.0.1:${PORT}/api/paper/monitor`, { method: 'POST' });
      await writeJson('runner-status.json', { checkedAt: new Date().toISOString(), mode: 'PAPER', ...result, monitor: 'checked' });
      if (result.created) console.log('[paper-auto] opened', result.created.symbol, result.created.side);
      else console.log('[paper-auto] no order:', result.reason);
    } else if (session.mode === 'LIVE' && liveTradingStatus().armed) {
      const result = await executeGeneratedLiveSignals();
      if (result.submitted?.length) console.log('[live-auto] submitted', result.submitted.map(item => item.brokerOrderId));
    }
  } catch (error) { console.error('[strategy-runner] cycle blocked:', error.message); try { const previous = await readJson('runner-status.json', {}); await writeJson('runner-status.json', { ...previous, checkedAt: new Date().toISOString(), scanStatus: 'FAILED', error: error.message, reason: `Cycle failed: ${error.message}`, completedStocks: previous.completedStocks || [], completedCount: previous.completedCount || 0 }); } catch {} }
  finally { runnerBusy = false; }
}, 60 * 1000);

app.listen(PORT, HOST, () => console.log(`API listening on http://${HOST}:${PORT}`));
