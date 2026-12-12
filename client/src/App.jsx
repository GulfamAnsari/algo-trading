import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import './styles.css';

const money = value => value == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'decimal', maximumFractionDigits: 2 }).format(value);
const dateTime = value => value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Unavailable';

export default function App() {
  const [status, setStatus] = useState(null);
  const [market, setMarket] = useState(null);
  const [signals, setSignals] = useState([]);
  const [signalUpdatedAt, setSignalUpdatedAt] = useState(null);
  const [trades, setTrades] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [totp, setTotp] = useState('');
  const [mpin, setMpin] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [lastRefresh, setLastRefresh] = useState(null);
  const [instrumentQuery, setInstrumentQuery] = useState('');
  const [instrumentResults, setInstrumentResults] = useState([]);
  const [masterBusy, setMasterBusy] = useState(false);
  const [masterMessage, setMasterMessage] = useState('');
  const [paperSymbol, setPaperSymbol] = useState('');
  const [paperSide, setPaperSide] = useState('BUY');
  const [paperStopLoss, setPaperStopLoss] = useState('');
  const [paperTarget, setPaperTarget] = useState('');
  const [paperBusy, setPaperBusy] = useState(false);
  const [paperMessage, setPaperMessage] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const s = await api.kotakStatus();
      setStatus(s);
      const t = await api.trades();
      setTrades(t);
      if (s.authenticated) {
        const m = await api.universe();
        setMarket(m);
        try { const signalData = await api.signals(); setSignals(signalData.signals || []); setSignalUpdatedAt(signalData.generatedAt || new Date().toISOString()); }
        catch (signalError) { setSignals([]); setSignalUpdatedAt(null); console.warn('Signal generation unavailable:', signalError.message); }
        try { await api.monitorPaper(); } catch (monitorError) { console.warn('Paper monitor skipped:', monitorError.message); }
        setTrades(await api.trades());
        setLastRefresh(new Date().toISOString());
      } else {
        setMarket(null);
        setSignals([]);
      }
    } catch (e) {
      setMarket(null);
      setError(e.message || 'Unable to load Kotak Neo market data.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const createPaperTrade = async event => {
    event.preventDefault(); setPaperBusy(true); setPaperMessage('');
    try {
      const result = await api.createOrder({ symbol: paperSymbol, side: paperSide, stopLoss: Number(paperStopLoss), target: Number(paperTarget) });
      setPaperMessage('Paper trade opened at verified Kotak LTP ' + money(result.trade.entry) + ' for ' + result.trade.quantity + ' shares.');
      setPaperStopLoss(''); setPaperTarget(''); await refresh();
    } catch (e) { setPaperMessage(e.message); }
    finally { setPaperBusy(false); }
  };

  const refreshMaster = async () => {
    setMasterBusy(true); setMasterMessage('Downloading latest Kotak NSE cash scrip master...');
    try { const result = await api.refreshInstrumentMaster(); setMasterMessage('Loaded ' + result.count + ' NSE equity instruments. Search to find exact pSymbol values.'); const found = await api.searchInstruments(instrumentQuery); setInstrumentResults(found.results || []); }
    catch (e) { setMasterMessage(e.message); }
    finally { setMasterBusy(false); }
  };
  const searchMaster = async value => {
    setInstrumentQuery(value);
    try { const found = await api.searchInstruments(value); setInstrumentResults(found.results || []); }
    catch { setInstrumentResults([]); }
  };

  const login = async event => {
    event.preventDefault(); setLoginBusy(true); setError('');
    try {
      await api.kotakLogin({ totp, mpin });
      setTotp(''); setMpin('');
      await refresh();
    } catch (e) { setError(e.message); }
    finally { setLoginBusy(false); }
  };

  const quotes = market?.quotes || [];
  const valid = quotes.filter(q => q.tradableForSignals);
  const invalid = quotes.filter(q => !q.tradableForSignals);
  const openTrades = trades.filter(t => t.status === 'OPEN');
  const pnl = trades.filter(t => t.status === 'CLOSED').reduce((sum, t) => sum + Number(t.pnl || 0), 0);

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">⌁</div><div><b>KOTAK<span> EDGE</span></b><small>LIVE DATA WORKBENCH</small></div></div>
      <div className="workspace-label">SYSTEM</div>
      <nav>
        <div className="nav-item active">◈ &nbsp; Market monitor</div>
        <div className="nav-item">▤ &nbsp; Paper ledger</div>
      </nav>
      <div className="sidebar-bottom"><div className="risk-mini"><div className="risk-mini-head">◉ Data integrity <span>STRICT</span></div><p>Unverified, stale or missing timestamps are blocked from signal use.</p></div></div>
    </aside>
    <main className="main">
      <header className="topbar"><div><span className="eyebrow">INDIA · KOTAK NEO</span><h1>Market data monitor</h1></div><div className="top-actions"><div className="feed-status"><i/> KOTAK NEO API ONLY</div><button className="icon-btn" onClick={refresh} disabled={loading}>{loading ? '…' : '↻'}</button><div className="date-label">PAPER ONLY</div></div></header>
      <div className="warning-banner"><b>LIVE DATA MODE</b><span>Only Kotak Neo API responses are displayed. Quotes are not assumed fresh merely because the REST request succeeded. No live orders are enabled.</span></div>
      {error && <div className="alert error">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
      <section className="stats-grid">
        <Stat label="API CONFIGURED" value={status?.configured ? 'YES' : 'NO'} detail="Local server credentials" />
        <Stat label="SESSION" value={status?.authenticated ? 'AUTHENTICATED' : 'NOT LOGGED IN'} detail={status?.authenticatedAt ? dateTime(status.authenticatedAt) : 'TOTP + MPIN required'} />
        <Stat label="FRESH QUOTES" value={valid.length} detail="Timestamp and OHLC validated" />
        <Stat label="REJECTED QUOTES" value={invalid.length} detail="Stale, missing time or invalid fields" />
      </section>

      {!status?.authenticated && <section className="panel auth-panel">
        <div className="panel-heading"><div><h2>Connect Kotak Neo session</h2><p>Credentials are read by the backend. TOTP and MPIN are sent only to your local server.</p></div><span className="tag">SESSION REQUIRED</span></div>
        <form onSubmit={login}>
          <div className="form-row"><label>Current 6-digit TOTP<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totp} onChange={e => setTotp(e.target.value.replace(/\D/g,'').slice(0,6))} required /></label><label>6-digit MPIN<input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={mpin} onChange={e => setMpin(e.target.value.replace(/\D/g,'').slice(0,6))} required /></label></div>
          <button className="primary-button" disabled={loginBusy || totp.length !== 6 || mpin.length !== 6}>{loginBusy ? 'Authenticating…' : 'Authenticate Kotak Neo'}</button>
        </form>
        <p className="form-hint">Never share your TOTP, MPIN, API token or session token. Session is memory-only and must be re-authenticated after server restart.</p>
      </section>}

      <section className="panel">
        <div className="panel-heading"><div><h2>Kotak instrument master</h2><p>Download the official NSE cash scrip master and resolve exact pSymbol values. This does not automatically add symbols to your trading universe.</p></div><button className="primary-button" onClick={refreshMaster} disabled={masterBusy || !status?.authenticated}>{masterBusy ? "Refreshing..." : "Refresh scrip master"}</button></div>
        {masterMessage && <div className="meta-line">{masterMessage}</div>}
        <label className="instrument-search">Search symbol or trading symbol<input value={instrumentQuery} onChange={e => searchMaster(e.target.value)} placeholder="e.g. RELIANCE, HDFCBANK" /></label>
        {instrumentResults.length > 0 && <div className="table-wrap"><table><thead><tr><th>SYMBOL</th><th>TRADING SYMBOL</th><th>pSymbol / NEO SYMBOL</th></tr></thead><tbody>{instrumentResults.slice(0,20).map(item => <tr key={item.pSymbol}><td>{item.symbol}</td><td>{item.tradingSymbol}</td><td><code>{item.neoSymbol}</code></td></tr>)}</tbody></table></div>}
      </section>

      <section className="panel">
        <div className="panel-heading"><div><h2>Configured instrument quotes</h2><p>Exact symbols must come from the Kotak Neo scrip master.</p></div><span className="tag green">{market?.provider || 'WAITING FOR SESSION'}</span></div>
        {!market && <div className="empty-state"><b>No market snapshot loaded</b><span>Authenticate and configure KOTAK_NEO_INSTRUMENTS in the server .env file.</span></div>}
        {market && <><div className="meta-line">Last API response: {dateTime(market.receivedAt)} · Source: {market.source}</div><div className="table-wrap"><table><thead><tr><th>INSTRUMENT</th><th>LTP</th><th>CHANGE</th><th>OPEN</th><th>HIGH</th><th>LOW</th><th>SOURCE TIME</th><th>QUALITY</th></tr></thead><tbody>{market.instruments.map(item => { const q=item.quote; return <tr key={item.symbol}><td><b>{item.name}</b><small className="subcell">{item.symbol} · {item.neoSymbol}</small></td><td>{money(q?.ltp)}</td><td className={Number(q?.change)>=0?'positive':'negative'}>{money(q?.change)}</td><td>{money(q?.ohlc?.open)}</td><td>{money(q?.ohlc?.high)}</td><td>{money(q?.ohlc?.low)}</td><td>{dateTime(q?.sourceTimestamp)}</td><td><span className={q?.tradableForSignals?'status-open':'status-closed'}>{q?.dataQuality || 'NO QUOTE'}</span></td></tr>; })}</tbody></table></div></>}
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2>Start paper trade</h2><p>Entry price is fetched from Kotak Neo and must pass source-timestamp validation. No broker order is sent.</p></div><span className="tag green">SIMULATED ONLY</span></div>
        <form onSubmit={createPaperTrade}>
          <div className="form-row">
            <label>Instrument<select value={paperSymbol} onChange={e => setPaperSymbol(e.target.value)} required><option value="">Select configured instrument</option>{(market?.instruments || []).map(item => <option key={item.symbol} value={item.symbol}>{item.symbol}</option>)}</select></label>
            <label>Side<select value={paperSide} onChange={e => setPaperSide(e.target.value)}><option value="BUY">BUY / LONG</option><option value="SELL">SELL / SHORT</option></select></label>
            <label>Stop-loss<input type="number" step="0.05" min="0.01" value={paperStopLoss} onChange={e => setPaperStopLoss(e.target.value)} required /></label>
            <label>Target<input type="number" step="0.05" min="0.01" value={paperTarget} onChange={e => setPaperTarget(e.target.value)} required /></label>
          </div>
          <button className="primary-button" disabled={paperBusy || !status?.authenticated || !market?.instruments?.find(item => item.symbol === paperSymbol)?.quote?.tradableForSignals}>{paperBusy ? "Creating paper trade..." : "Open paper trade at verified LTP"}</button>
        </form>
        {paperMessage && <div className="meta-line">{paperMessage}</div>}
      </section>

      <section className="panel">
        <div className="panel-heading"><div><h2>5-minute technical signals</h2><p>Kotak historical candles + fresh quote validation. Scores are rule-based rankings, not probabilities or guaranteed trades.</p></div><span className="tag">{signals.length} CANDIDATES</span></div>
        {signalUpdatedAt && <div className="meta-line">Generated: {dateTime(signalUpdatedAt)} · Only fresh quote-confirmed candidates are listed.</div>}
        {signals.length === 0 && <div className="empty-state"><b>No qualified signals</b><span>Insufficient candle history, weak technical agreement, stale quotes or unavailable broker data can all result in no candidates.</span></div>}
        {signals.length > 0 && <div className="table-wrap"><table><thead><tr><th>SYMBOL</th><th>DIRECTION</th><th>SCORE</th><th>ENTRY REF.</th><th>STOP</th><th>TARGET</th><th>R:R</th><th>DATA</th></tr></thead><tbody>{signals.map(signal => <tr key={signal.symbol}><td><b>{signal.symbol}</b><small className="subcell">{signal.label}</small></td><td className={signal.side === 'LONG' ? 'positive' : 'negative'}>{signal.side}</td><td>{signal.score}/100</td><td>{money(signal.entryReference)}</td><td>{money(signal.stopLossReference)}</td><td>{money(signal.targetReference)}</td><td>{signal.riskReward}</td><td>{signal.quoteQuality}</td></tr>)}</tbody></table></div>}
        <div className="form-hint">Signals are informational candidates only. Automatic entries and live-position protection are not enabled.</div>
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2>Paper ledger</h2><p>{openTrades.length} open · {trades.length} total · persisted locally</p></div><span className="tag green">PAPER ONLY</span></div>
        <div className="meta-line">Closed-trade realized P&amp;L: ₹{money(pnl)}. This is a local simulation ledger, not broker-reconciled P&amp;L.</div>
        {trades.length>0 && <div className="table-wrap"><table><thead><tr><th>SYMBOL</th><th>SIDE</th><th>ENTRY</th><th>QTY</th><th>STATUS</th><th>P&amp;L</th></tr></thead><tbody>{trades.slice(0,20).map(t=><tr key={t.id}><td>{t.symbol}</td><td>{t.side}</td><td>{money(t.entry)}</td><td>{t.quantity}</td><td>{t.status}</td><td>{money(t.pnl)}</td></tr>)}</tbody></table></div>}
      </section>
      <footer><span>KOTAK NEO API · NO SYNTHETIC MARKET DATA</span><span>LIVE ORDER PLACEMENT DISABLED</span><span>Last refresh: {dateTime(lastRefresh)}</span></footer>
    </main>
  </div>;
}
function Stat({label,value,detail}) { return <div className="stat-card"><div className="stat-top">{label}</div><strong>{value}</strong><small>{detail}</small></div>; }
