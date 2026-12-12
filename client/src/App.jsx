import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, BarChart3, Bell, BookOpen, CandlestickChart, ChevronDown, CircleHelp, Gauge, Layers3, Search, Settings2, ShieldCheck, Wallet } from 'lucide-react';
import { api } from './api.js';

const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));
const num = value => value == null ? '—' : Number(value).toFixed(2);

function Stat({ label, value, detail, icon: Icon, tone = '' }) {
  return <div className="stat-card"><div className="stat-top"><span>{label}</span><span className="stat-icon"><Icon size={16}/></span></div><strong className={tone}>{value}</strong><small>{detail}</small></div>;
}

function App() {
  const [universe, setUniverse] = useState({ stocks: [], indices: [], source: 'Loading demo feed…' });
  const [trades, setTrades] = useState([]);\n  const [signals, setSignals] = useState([]);
  const [selected, setSelected] = useState('RELIANCE');
  const [detail, setDetail] = useState(null);
  const [tab, setTab] = useState('overview');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState({ side: 'BUY', entry: '', stopLoss: '', target: '' });
  const [toast, setToast] = useState('');
  const refresh = async () => {
    try {
      const [u, t] = await Promise.all([api.universe(), api.trades()]);
      setUniverse(u); setTrades(t);
    } catch (e) { setError(e.message); }
  };
  useEffect(() => { refresh(); }, []);
  useEffect(() => {
    if (!selected) return;
    api.stock(selected).then(setDetail).catch(e => setError(e.message));
  }, [selected]);
  const all = useMemo(() => [...universe.stocks, ...universe.indices], [universe]);
  const filtered = all.filter(x => x.symbol.toLowerCase().includes(query.toLowerCase()) || x.sector.toLowerCase().includes(query.toLowerCase()));
  const openTrades = trades.filter(t => t.status === 'OPEN');
  const closedTrades = trades.filter(t => t.status === 'CLOSED');
  const pnl = closedTrades.reduce((s, t) => s + Number(t.pnl || 0), 0);
  const indicators = detail?.indicators || {};
  const change = detail?.candles?.length > 1 ? detail.candles.at(-1).close - detail.candles.at(-2).close : 0;
  const changePct = detail?.candles?.length > 1 ? change / detail.candles.at(-2).close * 100 : 0;
  const setField = (key, value) => setForm(f => ({ ...f, [key]: value }));
  const submitOrder = async e => {
    e.preventDefault(); setError('');
    try {
      const result = await api.createOrder({ symbol: selected, side: form.side, entry: Number(form.entry), stopLoss: Number(form.stopLoss), target: Number(form.target) });
      setToast(`Paper order filled · ${result.trade.quantity} shares · ${result.risk.riskReward}R`);
      setForm({ side: 'BUY', entry: '', stopLoss: '', target: '' }); refresh();
    } catch (e) { setError(e.message); }
  };
  const closeTrade = async trade => {
    const raw = window.prompt(`Enter simulated exit price for ${trade.symbol}`, String(trade.entry));
    if (raw === null) return;
    try { await api.closeTrade(trade.id, Number(raw)); refresh(); }
    catch (e) { setError(e.message); }
  };

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><CandlestickChart size={21}/></div><div><b>QUANT<span>EDGE</span></b><small>TRADING WORKBENCH</small></div></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav>
        <button className={tab === 'overview' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('overview')}><Layers3 size={17}/> Overview</button>
        <button className={tab === 'markets' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('markets')}><BarChart3 size={17}/> Market scanner</button>
        <button className={tab === 'paper' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('paper')}><Wallet size={17}/> Paper trading</button>
        <button className={tab === 'indicators' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('indicators')}><Activity size={17}/> Indicators</button>
      </nav>
      <div className="sidebar-bottom"><div className="risk-mini"><div className="risk-mini-head"><ShieldCheck size={16}/> Risk engine <span>ON</span></div><p>Paper-only execution. Every order passes pre-trade risk checks.</p></div><div className="profile"><div className="avatar">GA</div><div><b>Local workspace</b><small>Developer mode</small></div><Settings2 size={16}/></div></div>
    </aside>

    <main className="main">
      <header className="topbar"><div><span className="eyebrow">INDIA · CASH MARKET</span><h1>{tab === 'overview' ? 'Market overview' : tab === 'markets' ? 'Market scanner' : tab === 'paper' ? 'Paper trading' : 'Technical indicators'}</h1></div><div className="top-actions"><div className="feed-status"><i/> DEMO FEED</div><button className="icon-btn" title="Notifications"><Bell size={17}/></button><div className="date-label">LOCAL SIMULATION</div></div></header>
      <div className="warning-banner"><ShieldCheck size={16}/><span><b>SIMULATION MODE</b> — Sample candles only. No live prices or broker orders. Validate with real historical data before relying on signals.</span></div>
      {error && <div className="alert error">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
      {toast && <div className="alert success">{toast}<button onClick={() => setToast('')}>Dismiss</button></div>}

      {tab === 'overview' && <>
        <section className="stats-grid">
          <Stat label="PAPER CAPITAL" value={money(100000)} detail="Configured starting capital" icon={Wallet}/>
          <Stat label="REALIZED P&L" value={money(pnl)} detail={`${closedTrades.length} closed trades`} icon={pnl >= 0 ? ArrowUpRight : ArrowDownRight} tone={pnl >= 0 ? 'positive' : 'negative'}/>
          <Stat label="OPEN POSITIONS" value={openTrades.length} detail="Simulated positions" icon={Activity}/>
          <Stat label="TOTAL TRADES" value={trades.length} detail="Persisted locally as JSON" icon={Gauge}/>
        </section>
        <div className="section-heading"><div><h2>Market indices</h2><p>Index watchlist · demo candles</p></div><button className="text-button" onClick={() => setTab('markets')}>View scanner →</button></div>
        <div className="index-grid">{universe.indices.slice(0, 6).map(item => <button className={selected === item.symbol ? 'index-card chosen' : 'index-card'} key={item.symbol} onClick={() => setSelected(item.symbol)}><span>{item.symbol}</span><b>{money(item.candles.at(-1)?.close)}</b><small>{item.sector}</small></button>)}</div>
        <div className="content-grid">
          <section className="panel chart-panel"><div className="panel-heading"><div><span className="eyebrow">SELECTED INSTRUMENT</span><h2>{selected}</h2></div><span className="tag">5 MIN · DEMO</span></div>
            <div className="price-line"><strong>{money(indicators.price)}</strong><span className={change >= 0 ? 'positive' : 'negative'}>{change >= 0 ? '+' : ''}{num(change)} ({num(changePct)}%)</span></div>
            <div className="chart-wrap"><svg viewBox="0 0 760 220" preserveAspectRatio="none" role="img" aria-label="Demo closing price line chart"><defs><linearGradient id="area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#36d6a2" stopOpacity=".24"/><stop offset="100%" stopColor="#36d6a2" stopOpacity="0"/></linearGradient></defs>{[35,80,125,170].map(y => <line key={y} x1="0" x2="760" y1={y} y2={y} stroke="#253044" strokeDasharray="4 6"/>)}{detail?.candles?.length > 1 && (() => { const values = detail.candles.slice(-60).map(x => x.close), min = Math.min(...values), max = Math.max(...values), points = values.map((v, i) => `${i * (760 / (values.length - 1))},${195 - ((v - min) / (max - min || 1)) * 165}`).join(' '); return <><polygon points={`0,210 ${points} 760,210`} fill="url(#area)"/><polyline points={points} fill="none" stroke="#36d6a2" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/></>; })()}</svg><div className="chart-legend"><span><i/> CLOSE PRICE</span><span>LAST 60 CANDLES</span></div></div>
            <div className="quick-indicators"><div><small>RSI (14)</small><b>{num(indicators.rsi14)}</b></div><div><small>VWAP</small><b>{num(indicators.vwap)}</b></div><div><small>ADX (14)</small><b>{num(indicators.adx14)}</b></div><div><small>ATR (14)</small><b>{num(indicators.atr14)}</b></div></div>
          </section>
          <section className="panel order-panel"><div className="panel-heading"><div><span className="eyebrow">SIMULATED EXECUTION</span><h2>Quick order</h2></div><span className="tag green">PAPER</span></div>
            <form onSubmit={submitOrder}><label>Instrument<input value={selected} readOnly/></label><div className="side-toggle"><button type="button" className={form.side === 'BUY' ? 'buy selected' : 'buy'} onClick={() => setField('side', 'BUY')}>BUY / LONG</button><button type="button" className={form.side === 'SELL' ? 'sell selected' : 'sell'} onClick={() => setField('side', 'SELL')}>SELL / SHORT</button></div>
              <div className="form-row"><label>Entry price<input type="number" step="0.05" value={form.entry} onChange={e => setField('entry', e.target.value)} placeholder="e.g. 1250" required/></label><label>Stop loss<input type="number" step="0.05" value={form.stopLoss} onChange={e => setField('stopLoss', e.target.value)} placeholder="e.g. 1240" required/></label></div>
              <label>Target price<input type="number" step="0.05" value={form.target} onChange={e => setField('target', e.target.value)} placeholder="e.g. 1270" required/></label>
              <button className="primary-button" type="submit"> <ShieldCheck size={16}/> Validate & simulate order</button><small className="form-hint">Quantity is calculated from the configured per-trade risk budget.</small>
            </form>
          </section>
        </div>
        <div className="section-heading"><div><h2>Open paper positions</h2><p>Positions persisted on your local server</p></div><button className="text-button" onClick={() => setTab('paper')}>All trades →</button></div>
        <TradeTable trades={openTrades} onClose={closeTrade}/>
      </>}

      {tab === 'markets' && <section className="panel"><div className="panel-heading"><div><h2>Instrument universe</h2><p>Liquid NIFTY names and key indices · demo feed</p></div><div className="search-box"><Search size={15}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search symbol or sector"/></div></div><div className="table-wrap"><table><thead><tr><th>INSTRUMENT</th><th>TYPE / SECTOR</th><th>LAST (DEMO)</th><th>CHANGE</th><th>BIAS</th><th>SCORE</th><th>RSI</th></tr></thead><tbody>{filtered.map(item => { const d = item.candles, last = d.at(-1), prev = d.at(-2), delta = last.close - prev.close; return <tr key={item.symbol} onClick={() => { setSelected(item.symbol); setTab('overview'); }}><td><b>{item.symbol}</b></td><td>{item.sector}</td><td>{money(last.close)}</td><td className={delta >= 0 ? 'positive' : 'negative'}>{delta >= 0 ? '+' : ''}{num(delta)}</td><td className={signals.find(s => s.symbol === item.symbol)?.side === 'LONG' ? 'positive' : signals.find(s => s.symbol === item.symbol)?.side === 'SHORT' ? 'negative' : ''}>{signals.find(s => s.symbol === item.symbol)?.side || '—'}</td><td>{signals.find(s => s.symbol === item.symbol)?.score ?? '—'}/100</td><td>{num(signals.find(s => s.symbol === item.symbol)?.indicators?.rsi14)}</td></tr>; })}</tbody></table></div></section>}

      {tab === 'paper' && <section className="panel"><div className="panel-heading"><div><h2>Trade ledger</h2><p>All paper trades · no broker connection</p></div><span className="tag green">{trades.length} RECORDS</span></div><TradeTable trades={trades} onClose={closeTrade} showAll/></section>}

      {tab === 'indicators' && <div className="indicator-layout"><section className="panel"><div className="panel-heading"><div><h2>Indicator snapshot</h2><p>{selected} · latest available demo candle</p></div><select value={selected} onChange={e => setSelected(e.target.value)}>{all.map(x => <option key={x.symbol}>{x.symbol}</option>)}</select></div><div className="indicator-grid">{Object.entries({ 'EMA 9': indicators.ema?.[9], 'EMA 20': indicators.ema?.[20], 'EMA 50': indicators.ema?.[50], 'EMA 100': indicators.ema?.[100], 'EMA 200': indicators.ema?.[200], 'SMA 20': indicators.sma?.[20], 'SMA 50': indicators.sma?.[50], 'SMA 100': indicators.sma?.[100], 'SMA 200': indicators.sma?.[200], 'RSI 14': indicators.rsi14, 'Stochastic 14': indicators.stochastic14, 'CCI 20': indicators.cci20, 'MACD line': indicators.macd?.line, 'MACD signal': indicators.macd?.signal, 'MACD histogram': indicators.macd?.histogram, 'VWAP': indicators.vwap, 'OBV': indicators.obv, 'MFI 14': indicators.mfi14, 'ATR 14': indicators.atr14, 'ADX 14': indicators.adx14, '+DI / -DI': indicators.plusDI14 == null ? null : `${num(indicators.plusDI14)} / ${num(indicators.minusDI14)}`, 'Bollinger upper': indicators.bollinger?.upper, 'Bollinger middle': indicators.bollinger?.middle, 'Bollinger lower': indicators.bollinger?.lower, 'Keltner upper': indicators.keltner?.upper, 'Keltner lower': indicators.keltner?.lower, 'Supertrend proxy': indicators.supertrendProxy, 'Parabolic SAR': indicators.parabolicSar, 'Donchian high': indicators.donchian20?.upper, 'Donchian low': indicators.donchian20?.lower, 'Ichimoku Tenkan': indicators.ichimoku?.tenkan, 'Ichimoku Kijun': indicators.ichimoku?.kijun, 'Pivot': indicators.pivots?.pivot, 'Pivot R1': indicators.pivots?.r1, 'Pivot S1': indicators.pivots?.s1 }).map(([label, value]) => <div className="indicator-cell" key={label}><small>{label}</small><b>{typeof value === 'number' ? num(value) : value ?? '—'}</b></div>)}</div></section><aside className="panel note-panel"><BookOpen size={19}/><h3>Indicator notes</h3><p>Indicators are descriptive calculations, not standalone trade signals. Confirm trend, market breadth, liquidity, price structure and volume before evaluating a setup.</p><p>Some advanced indicators in this starter are explicitly proxies and should be replaced with fully validated implementations before strategy testing.</p></aside></div>}
      <footer><span>QUANTEDGE · LOCAL DEVELOPMENT BUILD</span><span>NO LIVE EXECUTION <CircleHelp size={13}/></span></footer>
    </main>
  </div>;
}

function TradeTable({ trades, onClose, showAll = false }) {
  if (!trades.length) return <div className="empty-state"><CandlestickChart size={24}/><b>No paper trades yet</b><span>Use Quick order to create a simulated position.</span></div>;
  return <div className="table-wrap"><table><thead><tr><th>SYMBOL</th><th>SIDE</th><th>ENTRY</th><th>STOP</th><th>TARGET</th><th>QTY</th><th>STATUS</th><th>P&L</th>{showAll && <th>ACTION</th>}</tr></thead><tbody>{trades.map(t => <tr key={t.id}><td><b>{t.symbol}</b></td><td className={t.side === 'BUY' ? 'positive' : 'negative'}>{t.side}</td><td>{num(t.entry)}</td><td>{num(t.stopLoss)}</td><td>{num(t.target)}</td><td>{t.quantity}</td><td><span className={t.status === 'OPEN' ? 'status-open' : 'status-closed'}>{t.status}</span></td><td className={Number(t.pnl) >= 0 ? 'positive' : 'negative'}>{money(t.pnl)}</td>{showAll && <td>{t.status === 'OPEN' ? <button className="close-button" onClick={() => onClose(t)}>Close</button> : '—'}</td>}</tr>)}</tbody></table></div>;
}

export default App;