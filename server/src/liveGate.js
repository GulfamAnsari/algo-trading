const ARM_PHRASE = 'I UNDERSTAND LIVE ORDERS';
let armedUntil = 0;

export function liveTradingStatus() {
  const configured = process.env.KOTAK_NEO_LIVE_ORDERS === 'true';
  const armed = configured && armedUntil > Date.now();
  return { configured, armed, armedUntil: armed ? new Date(armedUntil).toISOString() : null, maxOrderValue: Number(process.env.KOTAK_NEO_MAX_ORDER_VALUE || 25000), product: 'MIS', orderType: 'LIMIT', note: 'Live order placement is disabled by default. Arming expires after 15 minutes and resets on server restart.' };
}

export function armLiveTrading(confirmation) {
  if (process.env.KOTAK_NEO_LIVE_ORDERS !== 'true') throw new Error('Set KOTAK_NEO_LIVE_ORDERS=true on the server before arming live orders.');
  if (confirmation !== ARM_PHRASE) throw new Error('Exact confirmation phrase is required to arm live trading.');
  armedUntil = Date.now() + 15 * 60 * 1000;
  return liveTradingStatus();
}

export function disarmLiveTrading() {
  armedUntil = 0;
  return liveTradingStatus();
}

export function requireLiveTradingArmed() {
  if (!liveTradingStatus().armed) throw new Error('Live trading is not armed. Enable the server flag and complete the explicit arm confirmation.');
}
