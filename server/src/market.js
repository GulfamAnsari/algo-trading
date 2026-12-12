// Clearly-labelled deterministic sample data. Replace with a licensed live/historical
// market-data adapter before using this application for real market decisions.
const symbols = [
  ['RELIANCE', 'Energy'], ['HDFCBANK', 'Banking'], ['ICICIBANK', 'Banking'],
  ['INFY', 'IT'], ['TCS', 'IT'], ['LT', 'Infrastructure'],
  ['SBIN', 'Banking'], ['BHARTIARTL', 'Telecom'], ['TATAMOTORS', 'Auto'],
  ['SUNPHARMA', 'Pharma'], ['AXISBANK', 'Banking'], ['ITC', 'FMCG']
];
const indices = [
  ['NIFTY 50', 'Broad market'], ['NIFTY BANK', 'Banking'],
  ['NIFTY FINANCIAL SERVICES', 'Financials'], ['NIFTY IT', 'IT'],
  ['NIFTY AUTO', 'Auto'], ['NIFTY PHARMA', 'Pharma'],
  ['NIFTY METAL', 'Metal'], ['NIFTY FMCG', 'FMCG'],
  ['NIFTY REALTY', 'Realty'], ['NIFTY MIDCAP 100', 'Midcap'],
  ['NIFTY NEXT 50', 'Large-cap']
];

function candles(seed, base, count = 220) {
  let price = base;
  const out = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin((i + seed) / 8) * base * 0.0012;
    const drift = Math.cos((i + seed) / 19) * base * 0.0003;
    const open = price;
    const close = Math.max(1, open + wave + drift + Math.sin(i * 1.7 + seed) * base * 0.00045);
    const high = Math.max(open, close) + base * (0.0003 + (i % 4) * 0.00008);
    const low = Math.min(open, close) - base * (0.0003 + (i % 3) * 0.00008);
    out.push({ time: Date.now() - (count - i) * 5 * 60_000, open, high, low, close, volume: 80000 + ((i * 7919 + seed * 101) % 150000) });
    price = close;
  }
  return out;
}

export function getUniverse() {
  return {
    source: 'DEMO — NOT LIVE MARKET DATA',
    stocks: symbols.map(([symbol, sector], i) => ({ symbol, sector, candles: candles(i + 1, [1450, 1680, 1240, 1850, 3900, 3500, 820, 1580, 720, 1750, 1120, 450][i]) })),
    indices: indices.map(([symbol, sector], i) => ({ symbol, sector, candles: candles(i + 31, [24500, 52000, 24500, 39000, 24000, 22000, 9500, 56000, 900, 58000, 68000][i]) }))
  };
}