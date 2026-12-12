export function validatePaperOrder(order, settings, trades, openTrades = []) {
  const errors = [];
  const { capital, riskPerTradePct, maxDailyLossPct, maxTradesPerDay, maxConcurrentPositions, minimumRiskReward } = settings;
  const entry = Number(order.entry), stopLoss = Number(order.stopLoss), target = Number(order.target);
  if (!['BUY', 'SELL'].includes(order.side)) errors.push('Side must be BUY or SELL.');
  if (![entry, stopLoss, target].every(Number.isFinite) || entry <= 0 || stopLoss <= 0 || target <= 0) errors.push('Entry, stop-loss and target must be positive numbers.');
  if (order.side === 'BUY' && !(stopLoss < entry && target > entry)) errors.push('For BUY, stop-loss must be below entry and target above entry.');
  if (order.side === 'SELL' && !(target < entry && stopLoss > entry)) errors.push('For SELL, target must be below entry and stop-loss above entry.');
  const riskPerShare = Math.abs(entry - stopLoss);
  const rewardPerShare = Math.abs(target - entry);
  const rr = riskPerShare ? rewardPerShare / riskPerShare : 0;
  if (rr < minimumRiskReward) errors.push(`Risk/reward ${rr.toFixed(2)} is below configured minimum ${minimumRiskReward}.`);
  const riskBudget = capital * (riskPerTradePct / 100);
  const quantity = riskPerShare > 0 ? Math.floor(riskBudget / riskPerShare) : 0;
  if (!quantity) errors.push('Calculated quantity is zero; reduce stop distance or increase risk budget.');
  const today = new Date().toISOString().slice(0, 10);
  const todayTrades = trades.filter(t => t.createdAt?.slice(0, 10) === today);
  if (todayTrades.length >= maxTradesPerDay) errors.push('Daily trade limit reached.');
  if (openTrades.length >= maxConcurrentPositions) errors.push('Maximum concurrent positions reached.');
  const realizedLoss = todayTrades.reduce((s, t) => s + Math.min(0, Number(t.pnl || 0)), 0);
  if (Math.abs(realizedLoss) >= capital * maxDailyLossPct / 100) errors.push('Daily loss limit reached.');
  return { valid: errors.length === 0, errors, quantity, riskBudget, riskReward: Number(rr.toFixed(2)), estimatedExposure: quantity * entry };
}