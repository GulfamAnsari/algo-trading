export const DEFAULT_RISK_SETTINGS = Object.freeze({
  capital: 75000,
  riskPerTradePct: 0.5,
  maxDailyLossPct: 1.5,
  maxTradesPerDay: 3,
  maxConcurrentPositions: 2,
  minimumRiskReward: 1.5,
  minSignalScore: 80,
  minVolumeMultiplier: 0.8,
  targetRiskReward: 1.5,
  cooldownMinutes: 15,
  maxConsecutiveLosses: 2,
  allowLong: true,
  allowShort: true
});

const DEFAULTS = DEFAULT_RISK_SETTINGS;

const indiaDateKey = value => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(value);

export function validatePaperOrder(order = {}, settings = {}, trades = [], openTrades = []) {
  const config = { ...DEFAULTS, ...settings };
  const errors = [];
  for (const key of ['capital', 'riskPerTradePct', 'maxDailyLossPct', 'maxTradesPerDay', 'maxConcurrentPositions', 'minimumRiskReward', 'maxConsecutiveLosses']) {
    if (!Number.isFinite(Number(config[key])) || Number(config[key]) <= 0) errors.push(`Invalid risk setting: ${key}.`);
  }
  const entry = Number(order.entry), stopLoss = Number(order.stopLoss), target = Number(order.target);
  if (!String(order.symbol || '').trim()) errors.push('Symbol is required.');
  if (!['BUY', 'SELL'].includes(order.side)) errors.push('Side must be BUY or SELL.');
  if (![entry, stopLoss, target].every(Number.isFinite) || entry <= 0 || stopLoss <= 0 || target <= 0) errors.push('Entry, stop-loss and target must be positive numbers.');
  if (order.side === 'BUY' && !(stopLoss < entry && target > entry)) errors.push('For BUY, stop-loss must be below entry and target above entry.');
  if (order.side === 'SELL' && !(target < entry && stopLoss > entry)) errors.push('For SELL, target must be below entry and stop-loss above entry.');

  const riskPerShare = Math.abs(entry - stopLoss);
  const rewardPerShare = Math.abs(target - entry);
  const rr = riskPerShare > 0 ? rewardPerShare / riskPerShare : 0;
  if (rr < Number(config.minimumRiskReward)) errors.push(`Risk/reward ${rr.toFixed(2)} is below configured minimum ${config.minimumRiskReward}.`);
  const riskBudget = Number(config.capital) * Number(config.riskPerTradePct) / 100;
  const quantity = riskPerShare > 0 ? Math.floor(riskBudget / riskPerShare) : 0;
  if (!quantity) errors.push('Calculated quantity is zero; reduce stop distance or increase risk budget.');
  if (quantity * entry > Number(config.capital)) errors.push('Estimated position value exceeds configured capital.');

  const today = indiaDateKey(new Date());
  const todayTrades = trades.filter(t => t.createdAt && indiaDateKey(new Date(t.createdAt)) === today);
  if (todayTrades.length >= Number(config.maxTradesPerDay)) errors.push('Daily trade limit reached.');
  if (openTrades.length >= Number(config.maxConcurrentPositions)) errors.push('Maximum concurrent positions reached.');
  const realizedLoss = todayTrades.reduce((sum, t) => sum + Math.min(0, Number(t.pnl || 0)), 0) + todayTrades.filter(t => t.status === 'OPEN').reduce((sum, t) => sum + Math.min(0, Number(t.unrealizedPnl || 0)), 0);
  const dailyLossLimit = Number(config.capital) * Number(config.maxDailyLossPct) / 100;
  if (Math.abs(realizedLoss) >= dailyLossLimit) errors.push('Daily loss limit reached.');
  const recentClosedToday = todayTrades.filter(t => t.status === 'CLOSED').sort((a, b) => Date.parse(b.closedAt || b.createdAt) - Date.parse(a.closedAt || a.createdAt));
  let consecutiveLosses = 0;
  for (const trade of recentClosedToday) { if (Number(trade.pnl || 0) < 0) consecutiveLosses++; else break; }
  if (consecutiveLosses >= Number(config.maxConsecutiveLosses)) errors.push(`Trading paused after ${consecutiveLosses} consecutive losing trades today.`);

  return { valid: errors.length === 0, errors, quantity, riskBudget, riskReward: Number(rr.toFixed(2)), estimatedExposure: quantity * entry };
}
