import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import './styles.css';

const money = value => value == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'decimal', maximumFractionDigits: 2 }).format(value);
const dateTime = value => value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Unavailable';

export default function App() {
  const [status, setStatus] = useState(null);
  const [market, setMarket] = useState(null);
  const [signals, setSignals] = useState([]);
  const [scanRows, setScanRows] = useState([]);
  const [marketRegime, setMarketRegime] = useState(null);
  const [signalUpdatedAt, setSignalUpdatedAt] = useState(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanProgress, setScanProgress] = useState(null);
  const [historicalDiagnostics, setHistoricalDiagnostics] = useState(null);
  const [scanError, setScanError] = useState('');
  const [aiStatus, setAiStatus] = useState(null);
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
  const [tradingConfig, setTradingConfig] = useState(null);
  const [tradingSettings, setTradingSettings] = useState({ capital:75000, riskPerTradePct:0.5, maxDailyLossPct:1.5, maxTradesPerDay:3, maxConcurrentPositions:2, minimumRiskReward:1.5, minSignalScore:80, minVolumeMultiplier:0.8, targetRiskReward:1.5, cooldownMinutes:15, maxConsecutiveLosses:2, allowLong:true, allowShort:true });
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState('');
  const [analyticsRange, setAnalyticsRange] = useState('ALL');
  const [stockSort, setStockSort] = useState({ key:'changePercent', direction:'desc' });
  const [runnerSort, setRunnerSort] = useState({ key:'score', direction:'desc' });
  const [tradingMode, setTradingMode] = useState('PAPER');
  const [selectedUniverse, setSelectedUniverse] = useState('');
  const [stopLossPct, setStopLossPct] = useState('1');
  const [liveConfirmation, setLiveConfirmation] = useState('');
  const [strategyBusy, setStrategyBusy] = useState(false);
  const [strategyMessage, setStrategyMessage] = useState('');
  const [strategyToggleBusy, setStrategyToggleBusy] = useState('');
  const lastSignalFetchRef = useRef(0);
  const tradingSettingsLoadedRef = useRef(false);

  const runSequentialScan = useCallback(async () => {
    if (scanBusy) return;
    const configured = market?.instruments || [];
    const targets = configured.filter(item => selectedUniverse === 'CUSTOM'
      ? item.universe === 'CUSTOM'
      : selectedUniverse === 'ALL' || !selectedUniverse
        ? true
        : Array.isArray(item.universes) && item.universes.includes(selectedUniverse));
    if (!targets.length) {
      setScanError('No configured stocks found for ' + (selectedUniverse || 'the selected universe') + '. Refresh the instrument universe first.');
      return;
    }
    setScanBusy(true);
    setScanError('');
    setScanProgress({ current: 0, total: targets.length, symbol: targets[0].symbol, completed: 0, failed: 0 });
    setScanRows([]);
    setSignals([]);
    const completedRows = [];
    const qualifiedSignals = [];
    let regime = null;
    let diagnostics = null;
    for (let index = 0; index < targets.length; index += 1) {
      const instrument = targets[index];
      setScanProgress({ current: index + 1, total: targets.length, symbol: instrument.symbol, completed: index, failed: completedRows.filter(row => row.scanStatus === 'DATA_UNAVAILABLE').length });
      try {
        const result = await api.signals(selectedUniverse || 'ALL', instrument.symbol);
        const row = result.scanned?.[0];
        if (row) {
          completedRows.push(row);
          setScanRows([...completedRows]);
        }
        if (result.signals?.length) {
          qualifiedSignals.push(...result.signals);
          setSignals([...qualifiedSignals].sort((a,b) => b.score-a.score));
        }
        regime = result.marketRegime || regime;
        diagnostics = result.historicalData || diagnostics;
      } catch (error) {
        completedRows.push({ symbol: instrument.symbol, side: 'NEUTRAL', score: 0, executable: false, scanStatus: 'DATA_UNAVAILABLE', label: 'DATA UNAVAILABLE', dataError: error.message, rejectionReasons: [error.message], reasons: [] });
        setScanRows([...completedRows]);
      }
      setScanProgress({ current: index + 1, total: targets.length, symbol: instrument.symbol, completed: completedRows.length, failed: completedRows.filter(row => row.scanStatus === 'DATA_UNAVAILABLE').length });
    }
    setMarketRegime(regime);
    setHistoricalDiagnostics(diagnostics);
    setSignalUpdatedAt(new Date().toISOString());
    lastSignalFetchRef.current = Date.now();
    setScanProgress({ current: targets.length, total: targets.length, symbol: '', completed: completedRows.length, failed: completedRows.filter(row => row.scanStatus === 'DATA_UNAVAILABLE').length, done: true });
    setScanBusy(false);
  }, [market, selectedUniverse, scanBusy]);
  const [universeBusy, setUniverseBusy] = useState(false);
  const [chartSymbol, setChartSymbol] = useState('');
  const [chartInterval, setChartInterval] = useState('5min');
  const [chartCandles, setChartCandles] = useState([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState('');
  const [scannerOrder, setScannerOrder] = useState(null);
  const [scannerOrderBusy, setScannerOrderBusy] = useState(false);
  const [scannerOrderMessage, setScannerOrderMessage] = useState('');
  const [exitingTradeId, setExitingTradeId] = useState('');
  const [exitAllBusy, setExitAllBusy] = useState(false);
  const [exitMessage, setExitMessage] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const s = await api.kotakStatus();
      setStatus(s);
      try { setAiStatus(await api.aiStatus()); } catch (aiError) { setAiStatus({ enabled: true, status: 'UNAVAILABLE', reason: aiError.message }); }
      try { const config = await api.tradingConfig(); setTradingConfig(config); if (config.tradingSettings && !tradingSettingsLoadedRef.current) { setTradingSettings(config.tradingSettings); tradingSettingsLoadedRef.current = true; } setSelectedUniverse(current => current || (config.session?.running ? config.session.universe : config.universes?.find(item => item.available)?.id) || 'CUSTOM'); if (config.session?.running) { setTradingMode(config.session.mode); setStopLossPct(String(config.session.stopLossPct)); } } catch (configError) { console.warn('Trading configuration unavailable:', configError.message); }
      const t = await api.trades();
      setTrades(t);
      if (s.authenticated) {
        const m = await api.universe();
        setMarket(m);
        try { await api.monitorPaper(); } catch (monitorError) { console.warn('Paper monitor skipped:', monitorError.message); }
        setTrades(await api.trades());
        setLastRefresh(new Date().toISOString());
      } else {
        setMarket(null);
        setSignals([]);
        setScanRows([]);
        setMarketRegime(null);
      }
    } catch (e) {
      setMarket(null);
      setError(e.message || 'Unable to load Kotak Neo market data.');
    } finally { setLoading(false); }
  }, [selectedUniverse]);

  useEffect(() => {
    lastSignalFetchRef.current = 0;
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const exitPaperTrade = async trade => {
    if (!window.confirm('Exit ' + trade.symbol + ' at the latest verified Kotak market price?')) return;
    setExitingTradeId(trade.id); setExitMessage('');
    try {
      const result = await api.closeTrade(trade.id);
      setExitMessage(trade.symbol + ' exited at ₹' + money(result.trade.exit) + ' · P&L ₹' + money(result.trade.pnl) + ' (' + Number(result.trade.pnlPercent || 0).toFixed(2) + '%).');
      await refresh();
    } catch (e) { setExitMessage(e.message || 'Could not exit the selected trade.'); }
    finally { setExitingTradeId(''); }
  };

  const exitAllPaperTrades = async () => {
    if (!openTrades.length || !window.confirm('Exit all ' + openTrades.length + ' open paper positions at their latest verified Kotak market prices?')) return;
    setExitAllBusy(true); setExitMessage('');
    try {
      const result = await api.closeAllTrades();
      setExitMessage('Exit all completed: ' + result.closed.length + ' closed, ' + result.skipped.length + ' left open because a fresh verified quote was unavailable.');
      await refresh();
    } catch (e) { setExitMessage(e.message || 'Exit all could not be completed.'); }
    finally { setExitAllBusy(false); }
  };

  const createPaperTrade = async event => {
    event.preventDefault(); setPaperBusy(true); setPaperMessage('');
    try {
      const result = await api.createOrder({ symbol: paperSymbol, side: paperSide, stopLoss: Number(paperStopLoss), target: Number(paperTarget) });
      setPaperMessage('Paper trade opened at verified Kotak LTP ' + money(result.trade.entry) + ' for ' + result.trade.quantity + ' shares.');
      setPaperStopLoss(''); setPaperTarget(''); await refresh();
    } catch (e) { setPaperMessage(e.message); }
    finally { setPaperBusy(false); }
  };

  const syncUniverses = async () => {
    setUniverseBusy(true); setStrategyMessage('Downloading official NIFTY constituent lists and mapping Kotak scrips…');
    try {
      const result = await api.refreshUniverses();
      const config = await api.tradingConfig();
      setTradingConfig(config);
      setSelectedUniverse(current => current && config.universes.some(item => item.id === current && item.available) ? current : (config.universes.find(item => item.id === 'NIFTY50' && item.available)?.id || config.universes.find(item => item.available)?.id || 'CUSTOM'));
      setStrategyMessage(result.message + ' Mapped ' + result.universes.mappedInstruments + ' unique stocks.');
    } catch (e) { setStrategyMessage(e.message); }
    finally { setUniverseBusy(false); }
  };

  const startStrategy = async () => {
    setStrategyBusy(true); setStrategyMessage('');
    let armedHere = false;
    let armedStatus = null;
    try {
      if (tradingMode === 'LIVE') { armedStatus = await api.armLive(liveConfirmation); armedHere = true; }
      const savedSettings = await api.updateSettings(tradingSettings);
      setTradingSettings(savedSettings);
      const result = await api.startTrading({ mode: tradingMode, universe: selectedUniverse, stopLossPct: Number(stopLossPct) });
      setTradingConfig(current => ({ ...current, session: result.session, live: armedStatus || current?.live }));
      setStrategyMessage(result.message);
      setLiveConfirmation('');
    } catch (e) {
      if (armedHere) { try { await api.disarmLive(); } catch {} }
      setStrategyMessage(e.message);
    }
    finally { setStrategyBusy(false); }
  };
  const rearmLive = async () => {
    setStrategyBusy(true); setStrategyMessage('');
    try {
      const live = await api.armLive(liveConfirmation);
      setTradingConfig(current => ({ ...current, live }));
      setLiveConfirmation('');
      setStrategyMessage('Live execution gate re-armed for 15 minutes.');
    } catch (e) { setStrategyMessage(e.message); }
    finally { setStrategyBusy(false); }
  };

  const stopStrategy = async () => {
    setStrategyBusy(true); setStrategyMessage('');
    try {
      const result = await api.stopTrading();
      setTradingConfig(current => ({ ...current, session: result.session, live: { ...current?.live, armed: false } }));
      setStrategyMessage(result.message);
    } catch (e) { setStrategyMessage(e.message); }
    finally { setStrategyBusy(false); }
  };

  const updateTradingSetting = (key, value) => setTradingSettings(current => ({ ...current, [key]: value }));
  const saveTradingSettings = async () => {
    setSettingsBusy(true); setSettingsMessage('');
    try {
      const saved = await api.updateSettings(tradingSettings);
      setTradingSettings(saved);
      tradingSettingsLoadedRef.current = true;
      setTradingConfig(current => ({ ...current, tradingSettings: saved }));
      setSettingsMessage('Trading parameters saved. The running paper strategy reads risk and entry filters on its next scan.');
    } catch (e) { setSettingsMessage(e.message); }
    finally { setSettingsBusy(false); }
  };
  const changeStockSort = key => setStockSort(current => ({ key, direction: current.key === key && current.direction === 'desc' ? 'asc' : 'desc' }));
  const submitScannerPaperOrder = async () => {
    if (!scannerOrder) return;
    setScannerOrderBusy(true);
    setScannerOrderMessage('');
    try {
      const result = await api.createOrder({
        symbol: scannerOrder.symbol,
        side: scannerOrder.orderSide,
        stopLoss: Number(scannerOrder.stopLossReference),
        target: Number(scannerOrder.targetReference),
        signalScore: scannerOrder.score,
        signalSide: scannerOrder.side,
        signalGeneratedAt: signalUpdatedAt
      });
      setScannerOrderMessage('Paper ' + scannerOrder.orderSide + ' opened: ' + result.trade.quantity + ' shares at verified Kotak LTP ₹' + money(result.trade.entry) + '.');
      setScannerOrder(null);
      await refresh();
    } catch (e) {
      setScannerOrderMessage(e.message || 'Paper order could not be created.');
    } finally {
      setScannerOrderBusy(false);
    }
  };


  const toggleStrategy = async (key, enabled) => {
    setStrategyToggleBusy(key);
    setStrategyMessage('');
    try {
      const result = await api.updateStrategies({ [key]: enabled });
      setTradingConfig(current => ({ ...current, strategySettings: result.strategySettings }));
      lastSignalFetchRef.current = 0;
      if (status?.authenticated) {
        await runSequentialScan();
      }
      setStrategyMessage(result.message);
    } catch (e) { setStrategyMessage(e.message); }
    finally { setStrategyToggleBusy(''); }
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
  const chartInstrument = market?.instruments?.find(item => item.symbol === chartSymbol) || market?.instruments?.find(item => item.quote?.tradableForSignals) || market?.instruments?.[0] || null;
  useEffect(() => {
    if (!status?.authenticated || !chartInstrument?.neoSymbol) { setChartCandles([]); return; }
    let cancelled = false;
    const loadChart = async () => {
      setChartLoading(true); setChartError('');
      try {
        const token = chartInstrument.neoSymbol.split('|')[1];
        const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        const result = await api.historical({ exchange: chartInstrument.neoSymbol.split('|')[0], token, fromDate: yesterday, toDate: today, interval: chartInterval });
        if (!cancelled) setChartCandles((result.candles || []).slice(-72));
      } catch (e) { if (!cancelled) { setChartCandles([]); setChartError(e.message); } }
      finally { if (!cancelled) setChartLoading(false); }
    };
    loadChart();
    const timer = window.setInterval(loadChart, 60000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [status?.authenticated, chartInstrument?.symbol, chartInstrument?.neoSymbol, chartInterval]);
  useEffect(() => {
    if (!chartSymbol && market?.instruments?.length) {
      const preferred = market.instruments.find(item => item.symbol === 'NIFTY50') || market.instruments.find(item => item.quote?.tradableForSignals) || market.instruments[0];
      setChartSymbol(preferred.symbol);
    }
  }, [market?.instruments, chartSymbol]);
  const valid = quotes.filter(q => q.tradableForSignals);
  const invalid = quotes.filter(q => !q.tradableForSignals);
  const openTrades = trades.filter(t => t.status === 'OPEN');
  const closedTrades = trades.filter(t => t.status === 'CLOSED');
  const pnl = closedTrades.reduce((sum, t) => sum + Number(t.pnl || 0), 0);
  const winningTrades = closedTrades.filter(t => Number(t.pnl || 0) > 0).length;
  const winRate = closedTrades.length ? Math.round(winningTrades / closedTrades.length * 100) : null;
  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  const analyticsCutoff = analyticsRange === '7D' ? Date.now()-7*86400000 : analyticsRange === '30D' ? Date.now()-30*86400000 : analyticsRange === 'TODAY' ? new Date(todayKey+'T00:00:00+05:30').getTime() : 0;
  const analyticsClosed = closedTrades.filter(t => Date.parse(t.closedAt || t.updatedAt || t.createdAt || 0) >= analyticsCutoff);
  const analyticsOpen = openTrades.filter(t => Date.parse(t.createdAt || 0) >= analyticsCutoff);
  const analyticsRealized = analyticsClosed.reduce((sum,t)=>sum+Number(t.pnl||0),0);
  const marketBySymbol = new Map((market?.instruments || []).map(item=>[item.symbol,item.quote]));
  const analyticsUnrealized = analyticsOpen.reduce((sum,t)=>{const q=marketBySymbol.get(t.symbol); return sum+(q?.tradableForSignals ? (t.side==='BUY'?q.ltp-t.entry:t.entry-q.ltp)*t.quantity : 0);},0);
  const analyticsWinners = analyticsClosed.filter(t=>Number(t.pnl||0)>0);
  const analyticsLosers = analyticsClosed.filter(t=>Number(t.pnl||0)<0);
  const analyticsWinRate = analyticsClosed.length ? Math.round(analyticsWinners.length/analyticsClosed.length*100) : null;
  const grossProfit = analyticsWinners.reduce((sum,t)=>sum+Number(t.pnl||0),0);
  const grossLoss = Math.abs(analyticsLosers.reduce((sum,t)=>sum+Number(t.pnl||0),0));
  const analyticsProfitFactor = grossLoss ? (grossProfit/grossLoss).toFixed(2) : grossProfit ? '∞' : '—';
  const analyticsSorted = [...analyticsClosed].sort((a,b)=>Date.parse(a.closedAt||a.createdAt)-Date.parse(b.closedAt||b.createdAt));
  let equity=0, peak=0, maxDrawdown=0;
  analyticsSorted.forEach(t=>{equity+=Number(t.pnl||0); peak=Math.max(peak,equity); maxDrawdown=Math.max(maxDrawdown,peak-equity);});
  const dailyPerformanceMap = new Map();
  analyticsClosed.forEach(t=>{const key=new Date(t.closedAt||t.createdAt).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}); dailyPerformanceMap.set(key,(dailyPerformanceMap.get(key)||0)+Number(t.pnl||0));});
  const dailyPerformance = [...dailyPerformanceMap.entries()].sort((a,b)=>b[0].localeCompare(a[0])).slice(0,14);
  const openPnlFor = t => { const q=marketBySymbol.get(t.symbol); return q?.tradableForSignals ? Number(((t.side==='BUY'?q.ltp-t.entry:t.entry-q.ltp)*t.quantity).toFixed(2)) : null; };
  const openPnlPctFor = t => { const value=openPnlFor(t); const exposure=Number(t.entry)*Number(t.quantity); return value==null || !Number.isFinite(exposure) || exposure<=0 ? null : Number((value/exposure*100).toFixed(2)); };

  const sortedInstruments = [...(market?.instruments || [])].sort((a,b)=>{
    const get = item => stockSort.key === 'symbol' ? item.symbol : stockSort.key === 'ltp' ? Number(item.quote?.ltp ?? -Infinity) : stockSort.key === 'volume' ? Number(item.quote?.volume ?? -Infinity) : Number(item.quote?.changePercent ?? -Infinity);
    const av=get(a), bv=get(b); const compare=typeof av==='string'?av.localeCompare(bv):av-bv;
    return stockSort.direction==='asc'?compare:-compare;
  });


  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark stockmunch-mark">↗</div><div><b>Stock<span>Munch</span></b><small>ALGO TRADING</small></div></div>
      <div className="workspace-label">TRADING WORKSPACE</div>
      <nav>
        <a className="nav-item" href="#getting-started"><span>ⓘ</span> Getting started</a>
        <a className="nav-item active" href="#automated-trading"><span>▦</span> Dashboard</a>
        <a className="nav-item" href="#automated-trading"><span>⚙</span> Trading setup</a>
        <a className="nav-item" href="#market-monitor"><span>◉</span> Strategy & signals</a>
        <a className="nav-item" href="#positions"><span>▤</span> Positions & orders</a>
        <a className="nav-item" href="#positions"><span>◷</span> Trade history</a>
        <a className="nav-item" href="#performance"><span>▥</span> Analytics</a>
      </nav>
      <div className="sidebar-bottom"><div className="risk-mini"><div className="risk-mini-head">◉ Market feed <span>LIVE</span></div><p>Stale or unverified quotes are blocked from signal use.</p></div><div className="profile"><div className="avatar">SM</div><div><b>StockMunch</b><small>Trading workspace</small></div></div></div>
    </aside>
    <main className="main">
      <header className="topbar"><div className="topbar-context"><span className="top-select"><i className="market-pulse"/> {status?.authenticated ? 'Live market' : 'Market offline'} <b>⌄</b></span><span className="top-select">🇮🇳 NSE <b>⌄</b></span><span className="top-select">▥ {selectedUniverse || 'Choose universe'} <b>⌄</b></span></div><div className="top-actions"><div className="feed-status"><i/> {status?.authenticated ? 'KOTAK NEO CONNECTED' : 'KOTAK NEO DISCONNECTED'}</div><button className="icon-btn" onClick={refresh} disabled={loading}>{loading ? '…' : '↻'}</button><div className="avatar top-avatar">SM</div></div></header>
      <div className="welcome-row"><div className="welcome-icon">↗</div><div><h1>Welcome back, Trader!</h1><p>{tradingConfig?.session?.running ? 'Your algo trading is active. Monitor live signals and track performance.' : 'Your trading workspace is ready. Connect Kotak Neo and start with paper trading.'}</p></div><div className="welcome-status"><i/>{tradingConfig?.session?.running ? 'Trading active' : 'Trading stopped'}<small>{tradingConfig?.session?.running ? 'Since ' + dateTime(tradingConfig.session.startedAt) : 'Awaiting start'}</small></div></div>
      {error && <div className="alert error">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
      {!status?.authenticated && <section className="panel auth-panel">
        <div className="panel-heading" onClick={event => { if (event.target.closest("button,a,input,select")) return; event.currentTarget.parentElement.classList.toggle("is-collapsed"); }}><div><h2>Connect your Kotak Neo account</h2><p>Authenticate once to enable market data and strategy controls. Your credentials are sent only to your backend.</p></div><span className="tag">CONNECTION REQUIRED</span></div>
        <form onSubmit={login}>
          <div className="form-row"><label>Current 6-digit TOTP<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totp} onChange={e => setTotp(e.target.value.replace(/\D/g,'').slice(0,6))} required /></label><label>6-digit MPIN<input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={mpin} onChange={e => setMpin(e.target.value.replace(/\D/g,'').slice(0,6))} required /></label></div>
          <button className="primary-button" disabled={loginBusy || totp.length !== 6 || mpin.length !== 6}>{loginBusy ? 'Authenticating…' : 'Connect Kotak Neo'}</button>
        </form>
        <p className="form-hint">Never share your TOTP, MPIN, API token or session token. Re-authentication is required after a server restart.</p>
      </section>}
      <section className="stats-grid dashboard-stats hero-stats">
        <Stat label="REALIZED PAPER P&L" value={'₹' + money(pnl)} detail={closedTrades.length + ' closed trades'} />
        <Stat label="TODAY’S PAPER P&L" value={'₹' + money(closedTrades.filter(t => new Date(t.closedAt || t.updatedAt || t.createdAt || 0).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}) === new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})).reduce((sum,t)=>sum+Number(t.pnl||0),0))} detail="Closed today · paper ledger" />
        <Stat label="ACTIVE POSITIONS" value={openTrades.length} detail="Open paper positions" />
        <Stat label="WIN RATE" value={winRate === null ? '—' : winRate + '%'} detail={closedTrades.length + ' closed paper trades'} />
        <Stat label="VERIFIED QUOTES" value={valid.length} detail={valid.length + ' fresh · ' + invalid.length + ' rejected'} />
      </section>

      <section className="panel strategy-panel primary-workflow" id="automated-trading">
        <div className="panel-heading" onClick={event => { if (event.target.closest("button,a,input,select")) return; event.currentTarget.parentElement.classList.toggle("is-collapsed"); }}><div><span className="eyebrow">TRADING CONTROL</span><h2>Trading control center</h2><p>Choose the market universe, configure your stop-loss and start the strategy. Paper mode never sends broker orders.</p></div><div className="strategy-heading-actions"><span className={tradingConfig?.session?.running ? 'tag green' : 'tag'}>{tradingConfig?.session?.running ? 'STRATEGY RUNNING' : 'READY TO START'}</span></div></div>
        <div className="strategy-controls">
          <div className="strategy-field"><label>Execution mode</label><div className="mode-switch">
            <button type="button" className={tradingMode === 'PAPER' ? 'mode-option selected paper' : 'mode-option'} onClick={() => setTradingMode('PAPER')} disabled={!!tradingConfig?.session?.running}>Paper trading</button>
            <button type="button" className={tradingMode === 'LIVE' ? 'mode-option selected live' : 'mode-option'} onClick={() => setTradingMode('LIVE')} disabled={!!tradingConfig?.session?.running}>Live trading</button>
          </div><small>Paper simulates trades. Live mode can submit actual MIS orders and carries financial risk.</small></div>
          <div className="strategy-field"><label htmlFor="universe-select">Stock universe</label><select id="universe-select" value={selectedUniverse} onChange={e => setSelectedUniverse(e.target.value)} disabled={!!tradingConfig?.session?.running}>
            {(tradingConfig?.universes || []).map(item => <option key={item.id} value={item.id} disabled={!item.available}>{item.label} · {item.count} mapped</option>)}
          </select><small>Choose NIFTY 50, NIFTY 100 or your custom configured watchlist.</small></div>
          <div className="strategy-field"><label htmlFor="stop-pct">Stop-loss distance</label><div className="percent-input"><input id="stop-pct" type="number" min="0.1" max="5" step="0.1" value={stopLossPct} onChange={e => setStopLossPct(e.target.value)} disabled={!!tradingConfig?.session?.running}/><span>%</span></div><small>Target distance uses your configured target risk/reward multiple.</small></div>
        </div>
        <div className="parameter-heading"><div><b>Strategy & risk parameters</b><span>These values control position sizing, trade frequency and signal quality.</span></div><button type="button" className="sync-universe-button" onClick={saveTradingSettings} disabled={settingsBusy}>{settingsBusy?'Saving…':'Save parameters'}</button></div>
        <div className="parameter-grid">
          <label>Trading capital (₹)<input type="number" min="1000" step="1000" value={tradingSettings.capital} onChange={e=>updateTradingSetting('capital',Number(e.target.value))}/><small>Caps position value and determines the rupee risk budget.</small></label>
          <label>Risk per trade (%)<input type="number" min="0.1" max="2" step="0.1" value={tradingSettings.riskPerTradePct} onChange={e=>updateTradingSetting('riskPerTradePct',Number(e.target.value))}/><small>Limits planned loss if the stop is hit; quantity is sized from this.</small></label>
          <label>Daily max loss (%)<input type="number" min="0.1" max="10" step="0.1" value={tradingSettings.maxDailyLossPct} onChange={e=>updateTradingSetting('maxDailyLossPct',Number(e.target.value))}/><small>Stops new entries when realized plus marked open losses reach this daily budget.</small></label>
          <label>Max trades per day<input type="number" min="1" max="20" step="1" value={tradingSettings.maxTradesPerDay} onChange={e=>updateTradingSetting('maxTradesPerDay',Number(e.target.value))}/><small>Prevents overtrading and repeated low-quality setups.</small></label>
          <label>Max concurrent positions<input type="number" min="1" max="10" step="1" value={tradingSettings.maxConcurrentPositions} onChange={e=>updateTradingSetting('maxConcurrentPositions',Number(e.target.value))}/><small>Caps simultaneous exposure across symbols.</small></label>
          <label>Minimum risk/reward<input type="number" min="1" max="5" step="0.1" value={tradingSettings.minimumRiskReward} onChange={e=>updateTradingSetting('minimumRiskReward',Number(e.target.value))}/><small>Rejects trades where target reward is too small versus stop risk.</small></label>
          <label>Target risk/reward<input type="number" min="1" max="5" step="0.1" value={tradingSettings.targetRiskReward} onChange={e=>updateTradingSetting('targetRiskReward',Number(e.target.value))}/><small>Sets the automated target distance as a multiple of stop distance.</small></label>
          <label>Minimum signal score<input type="number" min="50" max="100" step="1" value={tradingSettings.minSignalScore} onChange={e=>updateTradingSetting('minSignalScore',Number(e.target.value))}/><small>Higher scores demand stronger agreement between enabled indicators.</small></label>
          <label>Minimum volume ratio<input type="number" min="0" max="10" step="0.1" value={tradingSettings.minVolumeMultiplier} onChange={e=>updateTradingSetting('minVolumeMultiplier',Number(e.target.value))}/><small>Requires latest 5-minute volume to meet this multiple of its 20-candle average.</small></label>
          <label>Symbol cooldown (minutes)<input type="number" min="0" max="240" step="5" value={tradingSettings.cooldownMinutes} onChange={e=>updateTradingSetting('cooldownMinutes',Number(e.target.value))}/><small>Prevents repeatedly re-entering the same stock too quickly.</small></label>
          <label>Consecutive loss limit<input type="number" min="1" max="10" step="1" value={tradingSettings.maxConsecutiveLosses} onChange={e=>updateTradingSetting('maxConsecutiveLosses',Number(e.target.value))}/><small>Pauses new entries after this many consecutive losing closed trades in a day.</small></label>
          <label className="parameter-check"><input type="checkbox" checked={tradingSettings.allowLong} onChange={e=>updateTradingSetting('allowLong',e.target.checked)}/> Allow long / BUY entries<small>Disable if your strategy should only take short setups.</small></label>
          <label className="parameter-check"><input type="checkbox" checked={tradingSettings.allowShort} onChange={e=>updateTradingSetting('allowShort',e.target.checked)}/> Allow short / SELL entries<small>Disable if your strategy should only take long setups.</small></label>
        </div>
        {settingsMessage && <div className="meta-line">{settingsMessage}</div>}
        {tradingMode === 'LIVE' && !tradingConfig?.session?.running && <div className="live-confirm-panel"><b>Live trading confirmation required</b><p>Live execution also requires both server flags to be enabled. The live arming window expires after 15 minutes.</p><label>Type exactly: I UNDERSTAND LIVE ORDERS<input value={liveConfirmation} onChange={e => setLiveConfirmation(e.target.value)} placeholder="I UNDERSTAND LIVE ORDERS" autoComplete="off"/></label></div>}
        {tradingMode === 'LIVE' && tradingConfig?.session?.running && !tradingConfig?.live?.armed && <div className="live-confirm-panel"><b>Live execution gate expired or disarmed</b><p>Re-arm the 15-minute live execution window to allow new signal entries.</p><label>Type exactly: I UNDERSTAND LIVE ORDERS<input value={liveConfirmation} onChange={e => setLiveConfirmation(e.target.value)} placeholder="I UNDERSTAND LIVE ORDERS" autoComplete="off"/></label><button type="button" className="live-start-button" onClick={rearmLive} disabled={strategyBusy || liveConfirmation !== 'I UNDERSTAND LIVE ORDERS' || !tradingConfig?.live?.configured || !tradingConfig?.autoExecutionConfigured}>{strategyBusy ? 'Re-arming…' : 'Re-arm live execution'}</button></div>}
        {tradingConfig?.session?.running && <div className="running-session"><span className="pulse-dot"/><div><b>{tradingConfig.session.mode === 'LIVE' ? 'Live strategy active' : 'Paper strategy active'}</b><small>{tradingConfig.session.universe} · {tradingConfig.session.instrumentCount} stocks · {tradingConfig.session.stopLossPct}% stop-loss · Started {dateTime(tradingConfig.session.startedAt)}</small></div></div>}
        {tradingConfig?.session?.running && <div className="runner-status-card"><div><b>Automatic paper-trading runner</b><span>{tradingConfig.runnerStatus?.checkedAt ? 'Last scan: '+dateTime(tradingConfig.runnerStatus.checkedAt) : 'Waiting for first scheduled scan'}</span></div><strong className={tradingConfig.runnerStatus?.created ? 'positive' : 'muted'}>{tradingConfig.runnerStatus?.created ? 'ORDER SIMULATED' : 'NO ORDER'}</strong><p>{tradingConfig.runnerStatus?.reason || 'The runner scans every 5 minutes during the 09:20–15:00 IST market window. It only enters when signals, quote freshness and risk checks all pass.'}</p>{tradingConfig.runnerStatus?.scanStatus === 'RUNNING' || tradingConfig.runnerStatus?.scanStatus === 'PROCESSING' ? <div className="runner-live-progress"><div className="runner-progress-meta"><b>Scanning: {tradingConfig.runnerStatus.activeSymbol || tradingConfig.runnerStatus.progress?.activeSymbol || 'Preparing…'}</b><span>{tradingConfig.runnerStatus.progress?.current || 0}/{tradingConfig.runnerStatus.progress?.total || 0} · {tradingConfig.runnerStatus.progress?.percent || 0}%</span></div><div className="runner-progress-track"><i style={{width:(tradingConfig.runnerStatus.progress?.percent || 0)+'%'}}/></div><small>Currently processing one stock at a time. Completed stocks appear in the table below.</small></div> : null}<small>{tradingConfig.runnerStatus?.candidates ?? '—'} eligible candidates · {tradingConfig.runnerStatus?.rejections?.length || 0} risk rejections · {tradingConfig.runnerStatus?.completedStocks?.length || 0} stocks completed</small>{Array.isArray(tradingConfig.runnerStatus?.completedStocks) && tradingConfig.runnerStatus.completedStocks.length > 0 && <div className="runner-completed-table-wrap"><div className="runner-table-heading"><b>Completed stock scans</b><span>{tradingConfig.runnerStatus.completedStocks.length} stocks · {tradingConfig.runnerStatus?.scanStatus === 'FAILED' ? 'last successful partial results' : 'latest cycle'}</span></div><table className="runner-completed-table"><thead><tr>{[{key:'symbol',label:'Stock'},{key:'side',label:'Side'},{key:'score',label:'Score'},{key:'status',label:'Status'},{key:'reason',label:'Reason'}].map(column => <th key={column.key}><button type="button" className="runner-sort-heading" onClick={() => setRunnerSort(current => ({ key:column.key, direction:current.key === column.key && current.direction === 'asc' ? 'desc' : 'asc' }))}>{column.label}<span>{runnerSort.key === column.key ? (runnerSort.direction === 'asc' ? ' ↑' : ' ↓') : ' ↕'}</span></button></th>)}</tr></thead><tbody>{[...tradingConfig.runnerStatus.completedStocks].sort((a,b) => { const key=runnerSort.key; const value = stock => key === 'symbol' ? String(stock.symbol || '') : key === 'side' ? String(stock.side || '') : key === 'score' ? (Number.isFinite(Number(stock.score)) ? Number(stock.score) : -1) : key === 'status' ? String(stock.executable ? 'ELIGIBLE' : stock.scanStatus || stock.label || 'REJECTED') : String((stock.rejectionReasons || stock.reasons || []).join(' ') || stock.dataError || 'Scan completed'); const left=value(a), right=value(b); const comparison=typeof left === 'number' && typeof right === 'number' ? left-right : String(left).localeCompare(String(right),undefined,{numeric:true,sensitivity:'base'}); return comparison * (runnerSort.direction === 'asc' ? 1 : -1); }).map((stock,index) => <tr key={stock.symbol || index}><td><b>{stock.symbol}</b></td><td>{stock.side || '—'}</td><td>{Number.isFinite(Number(stock.score)) ? Number(stock.score).toFixed(0) : '—'}</td><td><span className={stock.executable ? 'positive' : 'muted'}>{stock.executable ? 'ELIGIBLE' : stock.scanStatus || stock.label || 'REJECTED'}</span></td><td>{(stock.rejectionReasons || stock.reasons || []).join(' ') || stock.dataError || 'Scan completed'}</td></tr>)}</tbody></table></div>}</div>}
        <div className="strategy-actions">{tradingConfig?.session?.running
          ? <button type="button" className="stop-button" onClick={stopStrategy} disabled={strategyBusy}>{strategyBusy ? 'Stopping…' : 'Stop strategy'}</button>
          : <button type="button" className={tradingMode === 'LIVE' ? 'live-start-button' : 'primary-button'} onClick={startStrategy} disabled={strategyBusy || !status?.authenticated || !selectedUniverse || !Number.isFinite(Number(stopLossPct)) || Number(stopLossPct) < 0.1 || Number(stopLossPct) > 5 || (tradingMode === 'LIVE' && (liveConfirmation !== 'I UNDERSTAND LIVE ORDERS' || !tradingConfig?.live?.configured || !tradingConfig?.autoExecutionConfigured))}>{strategyBusy ? 'Starting…' : tradingMode === 'LIVE' ? 'Start actual trading' : 'Start paper trading'}</button>}
          {!tradingConfig?.session?.running && <button type="button" className="sync-universe-button" onClick={syncUniverses} disabled={universeBusy || !status?.authenticated}>{universeBusy ? 'Syncing NIFTY lists…' : 'Refresh stock universe'}</button>}
          <span className="strategy-footnote">{tradingMode === 'LIVE' ? (tradingConfig?.live?.configured && tradingConfig?.autoExecutionConfigured ? 'Live mode can place real orders. Verify broker protection and risk controls before arming.' : 'Live mode locked until both server-side live flags are enabled.') : 'Paper mode only — no broker orders are sent.'}</span>
        </div>
        {strategyMessage && <div className="meta-line strategy-message">{strategyMessage}</div>}
      </section>

      <section className="overview-grid">
        <div className="panel chart-panel">
          <div className="panel-heading chart-heading"><div><span className="eyebrow">MARKET MONITOR</span><h2>{chartInstrument?.name || 'Live market chart'}</h2><p>Kotak Neo historical candles · refreshed every minute</p></div><div className="chart-tools">
            <select aria-label="Chart instrument" value={chartInstrument?.symbol || ''} onChange={e => setChartSymbol(e.target.value)}>{(market?.instruments || []).map(item => <option key={item.symbol} value={item.symbol}>{item.symbol}</option>)}</select>
            <div className="interval-switch">{['1min','5min','15min','30min','60min'].map(value => <button key={value} className={chartInterval === value ? 'active' : ''} onClick={() => setChartInterval(value)}>{value.replace('min','m').replace('60m','1h')}</button>)}</div>
          </div></div>
          <div className="chart-price-line">{chartInstrument?.quote?.ltp ? <><strong>₹{money(chartInstrument.quote.ltp)}</strong><span className={Number(chartInstrument.quote.change)>=0?'positive':'negative'}>{chartInstrument.quote.changePercent == null ? 'Live quote' : (Number(chartInstrument.quote.changePercent)>=0?'+':'')+Number(chartInstrument.quote.changePercent).toFixed(2)+'%'}</span></> : <span className="muted">Waiting for a verified quote</span>}</div>
          <CandleChart candles={chartCandles} loading={chartLoading} error={chartError} />
          <div className="chart-foot"><span>● KOTAK NEO HISTORICAL</span><span>{chartCandles.length} candles · no synthetic prices</span></div>
        </div>
        <div className="panel signal-panel">
          <div className="panel-heading" onClick={event => { if (event.target.closest("button,a,input,select")) return; event.currentTarget.parentElement.classList.toggle("is-collapsed"); }}><div><span className="eyebrow">STRATEGY OUTPUT</span><h2>Live signals</h2><p>Rule-based candidates with quote validation</p></div><span className="tag green">{signals.length} FOUND</span></div>
          <div className="signal-list">
            {signals.slice(0,5).map(signal => <div className="signal-row" key={signal.symbol}><span className={signal.side === 'LONG' ? 'signal-side buy' : signal.side === 'SHORT' ? 'signal-side sell' : 'signal-side neutral'}>{signal.side}</span><div className="signal-detail"><b>{signal.symbol}</b><small>Entry ₹{money(signal.entryReference)} · SL ₹{money(signal.stopLossReference)} · TGT ₹{money(signal.targetReference)}</small></div><strong className="signal-score">{signal.score}%</strong></div>)}
            {!signals.length && <div className="empty-state"><b>No qualified signals yet</b><span>Validated candle history and a fresh Kotak quote are required before a candidate appears.</span></div>}
          </div>
          <div className="signal-footer">{signalUpdatedAt ? 'Updated ' + dateTime(signalUpdatedAt) : 'Waiting for signal scan'} <button onClick={refresh} disabled={loading}>Refresh ↗</button></div>
        </div>
      </section>
      <section className="panel market-panel" id="market-monitor">
        <div className="panel-heading"><div><h2>Market monitor</h2><p>Fresh Kotak quotes and rule-based technical candidates for the selected universe.</p></div><span className="tag green">{valid.length} FRESH QUOTES</span></div>
        <div className="strategy-toggle-header"><div><b>Technical strategies</b><span>Switch each signal input on or off independently.</span></div><span className="tag">{Object.values(tradingConfig?.strategySettings || { EMA:true, VWAP:true, RSI:true, MACD:true, ADX:true }).filter(Boolean).length} / 5 ACTIVE</span></div>
        <div className="strategy-toggle-grid">
          {[
            ['EMA','EMA trend','Trend direction using EMA 20 / 50'],
            ['VWAP','VWAP','Price relative to volume-weighted average'],
            ['RSI','RSI momentum','Momentum confirmation'],
            ['MACD','MACD','Momentum and trend confirmation'],
            ['ADX','ADX + DI','Trend strength and directional bias']
          ].map(([key,label,description]) => {
            const enabled = tradingConfig?.strategySettings?.[key] !== false;
            return <div className="strategy-toggle-card" key={key}>
              <div><b>{label}</b><small>{description}</small></div>
              <button type="button" role="switch" aria-checked={enabled} aria-label={'Toggle '+label} className={'strategy-switch '+(enabled?'on':'')} onClick={() => toggleStrategy(key,!enabled)} disabled={!!strategyToggleBusy}><span/></button>
            </div>;
          })}
        </div>
        <p className="strategy-toggle-note">At least 3 strategies must be enabled for a signal to qualify for automated entries. Changes apply to the next scan; existing positions are not closed.</p>
        <div className="live-scanner-heading">
          <div><b>Live stock scanner</b><span>{scanRows.length} stocks checked · Scores refresh on completed 5-minute candles · Quotes refresh every 15 seconds</span></div>
          <div className="live-scanner-actions"><small>{signalUpdatedAt ? 'Last scan ' + dateTime(signalUpdatedAt) : 'Waiting for first scan'}</small><button type="button" onClick={runSequentialScan} disabled={scanBusy || !status?.authenticated}>{scanBusy ? 'Scanning ' + (scanProgress?.current || 0) + '/' + (scanProgress?.total || 0) : 'Scan now ↻'}</button></div>
        </div>
        {scanBusy && scanProgress && <div className="scanner-progress-panel" role="status" aria-live="polite">
          <div className="scanner-progress-heading"><b>Scanning {scanProgress.symbol || 'stocks'}</b><span>{scanProgress.current} / {scanProgress.total} · {scanProgress.completed} completed · {scanProgress.failed} failed</span></div>
          <div className="scanner-progress-track"><div className="scanner-progress-fill" style={{ width: ((scanProgress.current / Math.max(1, scanProgress.total)) * 100) + '%' }} /></div>
          <small>Calculating each stock sequentially. Results appear as each stock finishes.</small>
        </div>}
        {!scanBusy && scanProgress?.done && <div className="scanner-progress-complete">Scan complete: {scanProgress.completed} stocks processed, {scanProgress.failed} data failures.</div>}
        {scanError && <div className="scanner-error">{scanError}</div>}
        <section className="market-regime-panel" aria-live="polite">
          <div className="market-regime-title"><div><b>NIFTY 50 market regime</b><span>Index-level confirmation · completed 5-minute candles</span></div><strong className={marketRegime?.regime==='BULLISH'?'positive':marketRegime?.regime==='BEARISH'?'negative':'muted'}>{marketRegime?.regime || 'WAITING'}</strong></div>
          <div className="market-regime-metrics"><div><small>INDEX LEVEL</small><b>{marketRegime?.price==null?'—':'₹'+money(marketRegime.price)}</b></div><div><small>REGIME SCORE</small><b>{marketRegime?.score==null?'—':marketRegime.score+'/100'}</b></div><div><small>EMA 20 / 50</small><b>{marketRegime?.indicators?money(marketRegime.indicators.ema20)+' / '+money(marketRegime.indicators.ema50):'—'}</b></div><div><small>VWAP</small><b>{marketRegime?.indicators?money(marketRegime.indicators.vwap):'—'}</b></div><div><small>RSI / ADX</small><b>{marketRegime?.indicators?Number(marketRegime.indicators.rsi14).toFixed(1)+' / '+(marketRegime.indicators.adx14==null?'—':Number(marketRegime.indicators.adx14).toFixed(1)):'—'}</b></div></div>
          <p>{marketRegime?.status==='UNAVAILABLE'?'Fail-closed: no directional entries can qualify until NIFTY 50 historical data is available. '+(marketRegime.error||''):marketRegime?.regime==='SIDEWAYS'?'Sideways regime: only unusually strong stock signals (at least max(90, configured minimum + 10)) are allowed.':marketRegime?.regime==='BULLISH'?'Only LONG stock candidates are eligible. SHORT candidates remain visible but are blocked by the market filter.':'Only SHORT stock candidates are eligible. LONG candidates remain visible but are blocked by the market filter.'}</p>
        </section>

        <div className="scanner-summary">
          <div><small>STOCKS CHECKED</small><b>{scanRows.length}</b></div>
          <div><small>QUALIFIED</small><b className="positive">{scanRows.filter(row => row.scanStatus === 'QUALIFIED').length}</b></div>
          <div><small>DATA UNAVAILABLE</small><b className="negative">{scanRows.filter(row => row.scanStatus === 'DATA_UNAVAILABLE' || row.dataError).length}</b></div>
          <div><small>INSUFFICIENT DATA</small><b>{scanRows.filter(row => row.scanStatus === 'INSUFFICIENT_DATA').length}</b></div>
          <div><small>FILTER REJECTIONS</small><b>{scanRows.filter(row => row.scanStatus === 'REJECTED').length}</b></div>
          <div><small>MIN SCORE</small><b>{tradingSettings.minSignalScore}/100</b></div>
        </div>
        <section className="ai-intelligence-panel" aria-live="polite">
           <div className="ai-panel-heading"><div><b>AI Intelligence</b><span>Shadow research · adaptive regime/anomaly inference · no authority over technical qualification or orders</span></div><span className={'ai-health-pill '+(aiStatus?.enabled && aiStatus?.ok!==false && aiStatus?.status!=='UNAVAILABLE'?'ready':'unavailable')}>{!aiStatus ? 'CHECKING' : !aiStatus.enabled ? 'DISABLED' : aiStatus.status==='UNAVAILABLE' || aiStatus.ok===false ? 'UNAVAILABLE' : 'SERVICE ONLINE'}</span></div>
           <div className="ai-model-grid">
             <div><small>AI SERVICE</small><b>{!aiStatus ? 'CHECKING' : !aiStatus.enabled ? 'NOT CONFIGURED' : aiStatus.status==='UNAVAILABLE' || aiStatus.ok===false ? 'UNAVAILABLE' : 'ONLINE'}</b></div>
             <div><small>TARGET / STOP PROBABILITY</small><b>{aiStatus?.models?.lightgbm_xgboost || 'UNKNOWN'}</b></div>
             <div><small>MARKET REGIME</small><b>{aiStatus?.models?.hmm || 'UNKNOWN'}</b></div>
             <div><small>FINBERT NEWS</small><b>{aiStatus?.models?.finbert || 'UNKNOWN'}</b></div>
             <div><small>ANOMALY DETECTION</small><b>{aiStatus?.models?.isolation_forest || 'UNKNOWN'}</b></div>
             <div><small>STOCKMUNCH NEWS API</small><b>{aiStatus?.stockmunch || 'UNKNOWN'}</b></div>
           </div>
           <div className="ai-panel-foot"><span>{scanRows.length} scanned · {scanRows.filter(row=>row.ai?.probabilityStatus==='AVAILABLE').length} trained probability outputs · {scanRows.filter(row=>String(row.ai?.regime?.status||'').startsWith('AVAILABLE')).length} regime outputs · {scanRows.filter(row=>String(row.ai?.anomaly?.status||'').startsWith('AVAILABLE')).length} anomaly outputs · {scanRows.filter(row=>row.ai?.newsSentiment?.status==='AVAILABLE').length} news scores</span><span>{aiStatus?.capabilities ? 'Adaptive regime/anomaly can run without labels. Target/stop probability requires a trained, validated labelled dataset. News requires StockMunch URL.' : aiStatus?.reason || 'AI outputs are advisory annotations only.'}</span></div>
         </section>
         {historicalDiagnostics && <div className="scanner-telemetry"><b>Historical API</b><span>{historicalDiagnostics.requests} requests</span><span>{historicalDiagnostics.cacheHits} cache hits</span><span>{historicalDiagnostics.rateLimits} throttles</span><span>{historicalDiagnostics.retries} retries</span><span>{historicalDiagnostics.cooldownRemainingMs > 0 ? 'Cooldown ' + Math.ceil(historicalDiagnostics.cooldownRemainingMs / 1000) + 's' : 'Queue ready'}</span></div>}
        {!scanRows.length && <div className="empty-state compact-empty"><b>No scan results yet</b><span>Connect Kotak Neo and run a scan to see every instrument, its score and rejection reason.</span></div>}
        {!!scanRows.length && <div className="perfect-score-summary" role="status"><b>100/100 · ALL CONDITIONS PASS</b><span>{scanRows.filter(row => {
          const q = row.qualification || {};
          return row.scanStatus === 'QUALIFIED' && Number(row.score) === 100 && row.side !== 'NEUTRAL' &&
            q.technicalPassed === true && q.scorePassed === true && q.entryQualityPassed === true &&
            q.volumePassed === true && q.directionEnabled === true && q.marketGateApplicable === true &&
            q.marketGatePassed === true && q.quotePassed === true && !(row.rejectionCategories || []).length;
        }).length} stocks currently meet every qualification gate. These rows are highlighted below; no match is shown if none qualify.</span></div>}
        {!!scanRows.length && <div className="scanner-factor-table-wrap"><table className="scanner-factor-table"><thead><tr><th>SYMBOL</th><th>STATUS</th><th>REASON</th><th>MARKET / GATE</th><th>SCORE</th><th>SIDE</th><th>EMA 20</th><th>EMA 50</th><th>VWAP</th><th>RSI</th><th>MACD HIST.</th><th>ADX</th><th>+DI / -DI</th><th>REL. VOL.</th><th>ENTRY</th><th>STOP LOSS</th><th>TARGET</th><th>ACTION</th><th>AI P(T&gt;S)</th><th>NEWS</th><th>AI REGIME</th><th>ANOMALY</th><th>AI STATUS</th></tr></thead><tbody>{scanRows.map(row => {
          const q = row.qualification || {};
          const perfectScore = row.scanStatus === 'QUALIFIED' && Number(row.score) === 100 && row.side !== 'NEUTRAL' &&
            q.technicalPassed === true && q.scorePassed === true && q.entryQualityPassed === true &&
            q.volumePassed === true && q.directionEnabled === true && q.marketGateApplicable === true &&
            q.marketGatePassed === true && q.quotePassed === true && !(row.rejectionCategories || []).length;
          return <tr key={row.symbol} className={perfectScore ? 'perfect-score-row' : ''}><td><b>{row.symbol}</b>{perfectScore && <span className="perfect-score-tag">ALL CHECKS PASS</span>}</td><td><span className={'scanner-status '+(row.scanStatus==='QUALIFIED'?'positive':row.scanStatus==='REJECTED'?'negative':'')}>{row.scanStatus || '—'}</span></td><td className="scanner-reason-cell">{(row.rejectionReasons?.length ? row.rejectionReasons : row.scanStatus==='QUALIFIED' ? ['All scanner qualification gates passed.'] : row.dataError ? [row.dataError] : row.rejectionCategories?.length ? row.rejectionCategories.map(reason => reason.replaceAll('_',' ')) : [row.label || 'No detailed rejection reason returned.']).map((reason,index) => <div key={index} className="scanner-reason-line">• {reason}</div>)}</td><td className="scanner-market-cell"><b className={row.marketRegimeAllowed===false?'negative':'positive'}>{row.marketRegime || 'UNAVAILABLE'}{row.marketRegimeAllowed===false?' · BLOCKED':' · ALIGNED'}</b><span title={row.marketRegimeReason || ''}>{row.marketRegimeReason || 'Market gate reason unavailable.'}</span></td><td>{row.dataError || row.scanStatus==='INSUFFICIENT_DATA' ? '—' : <b className={Number(row.score)>=Number(tradingSettings.minSignalScore)?'positive':'muted'}>{row.score ?? 0}/100</b>}</td><td className={row.side==='LONG'?'positive':row.side==='SHORT'?'negative':''}>{row.side || '—'}</td><td>{(() => { const v=row.indicators, enabled=tradingConfig?.strategySettings?.EMA!==false, price=Number(row.quote?.ltp ?? row.entryReference), pass=row.side==='LONG'?Number(v?.ema?.[20])>Number(v?.ema?.[50])&&price>Number(v?.ema?.[20]):row.side==='SHORT'?Number(v?.ema?.[20])<Number(v?.ema?.[50])&&price<Number(v?.ema?.[20]):false; return !enabled?<span className="scanner-check disabled">OFF</span>:!v||!Number.isFinite(price)||v.ema?.[20]==null||v.ema?.[50]==null?<span className="scanner-check unavailable">—</span>:<span className={'scanner-check '+(pass?'passed':'failed')}>{money(v.ema[20])} <b>{pass?'✓':'✕'}</b></span>; })()}</td><td>{(() => { const v=row.indicators, enabled=tradingConfig?.strategySettings?.EMA!==false, price=Number(row.quote?.ltp ?? row.entryReference), pass=row.side==='LONG'?Number(v?.ema?.[20])>Number(v?.ema?.[50])&&price>Number(v?.ema?.[20]):row.side==='SHORT'?Number(v?.ema?.[20])<Number(v?.ema?.[50])&&price<Number(v?.ema?.[20]):false; return !enabled?<span className="scanner-check disabled">OFF</span>:v?.ema?.[50]==null?<span className="scanner-check unavailable">—</span>:<span className={'scanner-check '+(pass?'passed':'failed')}>{money(v.ema[50])} <b>{pass?'✓':'✕'}</b></span>; })()}</td><td>{(() => { const v=row.indicators, enabled=tradingConfig?.strategySettings?.VWAP!==false, price=Number(row.quote?.ltp ?? row.entryReference), pass=row.side==='LONG'?price>Number(v?.vwap):row.side==='SHORT'?price<Number(v?.vwap):false; return !enabled?<span className="scanner-check disabled">OFF</span>:!v||!Number.isFinite(price)||v.vwap==null?<span className="scanner-check unavailable">—</span>:<span className={'scanner-check '+(pass?'passed':'failed')}>{money(v.vwap)} <b>{pass?'✓':'✕'}</b></span>; })()}</td><td>{(() => { const v=row.indicators, enabled=tradingConfig?.strategySettings?.RSI!==false, pass=row.side==='LONG'?Number(v?.rsi14)>=52&&Number(v?.rsi14)<=68:row.side==='SHORT'?Number(v?.rsi14)<=48&&Number(v?.rsi14)>=32:false; return !enabled?<span className="scanner-check disabled">OFF</span>:v?.rsi14==null?<span className="scanner-check unavailable">—</span>:<span className={'scanner-check '+(pass?'passed':'failed')}>{Number(v.rsi14).toFixed(1)} <b>{pass?'✓':'✕'}</b></span>; })()}</td><td>{(() => { const v=row.indicators, enabled=tradingConfig?.strategySettings?.MACD!==false, value=Number(v?.macd?.histogram), pass=row.side==='LONG'?value>0:row.side==='SHORT'?value<0:false; return !enabled?<span className="scanner-check disabled">OFF</span>:v?.macd?.histogram==null?<span className="scanner-check unavailable">—</span>:<span className={'scanner-check '+(pass?'passed':'failed')}>{value.toFixed(3)} <b>{pass?'✓':'✕'}</b></span>; })()}</td><td>{(() => { const v=row.indicators, enabled=tradingConfig?.strategySettings?.ADX!==false, pass=Number(v?.adx14)>=20&&(row.side==='LONG'?Number(v?.plusDI14)>Number(v?.minusDI14):row.side==='SHORT'?Number(v?.minusDI14)>Number(v?.plusDI14):false); return !enabled?<span className="scanner-check disabled">OFF</span>:v?.adx14==null?<span className="scanner-check unavailable">—</span>:<span className={'scanner-check '+(pass?'passed':'failed')}>{Number(v.adx14).toFixed(1)} <b>{pass?'✓':'✕'}</b></span>; })()}</td><td>{(() => { const v=row.indicators, enabled=tradingConfig?.strategySettings?.ADX!==false, pass=Number(v?.adx14)>=20&&(row.side==='LONG'?Number(v?.plusDI14)>Number(v?.minusDI14):row.side==='SHORT'?Number(v?.minusDI14)>Number(v?.plusDI14):false); return !enabled?<span className="scanner-check disabled">OFF</span>:v?.plusDI14==null?<span className="scanner-check unavailable">—</span>:<span className={'scanner-check '+(pass?'passed':'failed')}>{Number(v.plusDI14).toFixed(1)+' / '+Number(v.minusDI14).toFixed(1)} <b>{pass?'✓':'✕'}</b></span>; })()}</td><td>{row.volumeRatio==null?'—':Number(row.volumeRatio).toFixed(2)+'×'}</td><td>{row.scanStatus==='QUALIFIED' && row.entryReference!=null ? '₹'+money(row.entryReference) : '—'}</td><td>{row.scanStatus==='QUALIFIED' && row.stopLossReference!=null ? '₹'+money(row.stopLossReference) : '—'}</td><td>{row.scanStatus==='QUALIFIED' && row.targetReference!=null ? '₹'+money(row.targetReference) : '—'}</td><td>{row.scanStatus==='QUALIFIED' && row.orderSide && row.quote?.tradableForSignals && row.stopLossReference!=null && row.targetReference!=null ? <button type="button" className={'scanner-order-btn '+(row.orderSide==='BUY'?'buy':'sell')} onClick={()=>{setScannerOrder(row);setScannerOrderMessage('');}}>{row.orderSide} · PAPER</button> : <span className="muted">—</span>}</td><td>{row.ai?.targetBeforeStopProbability==null?(row.ai?.probabilityStatus||'NOT RUN'):(Number(row.ai.targetBeforeStopProbability)*100).toFixed(1)+'%'}</td><td><span className={'ai-cell '+(row.ai?.newsSentiment?.status==='AVAILABLE'?'positive':'')}>{row.ai?.newsSentiment?.status==='AVAILABLE' ? row.ai.newsSentiment.label : (row.ai?.stockmunchStatus || row.ai?.newsSentiment?.status || 'NOT RUN')}</span></td><td>{row.ai?.regime?.label || row.ai?.regime?.status || 'NOT RUN'}{row.ai?.regime?.status==='AVAILABLE_ADAPTIVE'?' · ADAPTIVE':''}</td><td>{String(row.ai?.anomaly?.status||'').startsWith('AVAILABLE')?(row.ai.anomaly.flag?'ANOMALY':'NORMAL'):(row.ai?.anomaly?.status||'NOT RUN')}</td><td><span className={'ai-cell '+(row.ai?.status==='SHADOW_ONLY'?'positive':'')}>{row.ai?.status || (row.dataError?'DATA ERROR':'NOT RUN')}</span></td></tr>; })}</tbody></table></div>}


        {scannerOrder && <div className="scanner-order-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget && !scannerOrderBusy)setScannerOrder(null);}}>
          <section className="scanner-order-modal" role="dialog" aria-modal="true" aria-labelledby="scanner-order-title">
            <div className="scanner-order-modal-head"><div><span className="eyebrow">PAPER ORDER CONFIRMATION</span><h3 id="scanner-order-title">{scannerOrder.orderSide} {scannerOrder.symbol}</h3><p>Technical score {scannerOrder.score}/100 · {scannerOrder.marketRegime || 'Market regime unavailable'}</p></div><button type="button" className="icon-btn" onClick={()=>setScannerOrder(null)} disabled={scannerOrderBusy}>×</button></div>
            <div className="scanner-order-levels">
              <div><small>REFERENCE ENTRY</small><b>₹{money(scannerOrder.entryReference)}</b></div>
              <div><small>STOP LOSS</small><b className="negative">₹{money(scannerOrder.stopLossReference)}</b></div>
              <div><small>TARGET</small><b className="positive">₹{money(scannerOrder.targetReference)}</b></div>
              <div><small>RISK : REWARD</small><b>1 : {Number(Math.abs(scannerOrder.targetReference-scannerOrder.entryReference)/Math.abs(scannerOrder.entryReference-scannerOrder.stopLossReference)).toFixed(2)}</b></div>
            </div>
            <p className="scanner-order-disclaimer">The backend fetches a fresh Kotak quote and recalculates quantity against your risk limits. If the quote is stale, the stop/target is invalid, or a risk rule fails, the order is rejected. This action creates a simulated paper trade only; it never submits a live broker order.</p>
            {scannerOrderMessage && <div className="scanner-order-message">{scannerOrderMessage}</div>}
            <div className="scanner-order-actions"><button type="button" className="secondary-btn" onClick={()=>setScannerOrder(null)} disabled={scannerOrderBusy}>Cancel</button><button type="button" className={'scanner-order-btn '+(scannerOrder.orderSide==='BUY'?'buy':'sell')} onClick={submitScannerPaperOrder} disabled={scannerOrderBusy}>{scannerOrderBusy?'Creating…':'Confirm Paper '+scannerOrder.orderSide}</button></div>
          </section>
        </div>}
        <div className="technical-engine-heading"><div><b>Multi-timeframe technical engine</b><span>Engine v2 · 5m entry · 15m confirmation · 1h context · paper evaluation</span></div><span className="tag green">PAPER MODE</span></div>
        {!!scanRows.length && <div className="multi-timeframe-table-wrap"><div className="multi-timeframe-table-title"><b>Multi-timeframe stock comparison</b><span>One row per scanned stock · 5m entry · 15m confirmation · 1h context</span></div><table className="multi-timeframe-table"><thead><tr><th>STOCK</th><th>SIDE</th><th>SCORE</th><th>5M ENTRY</th><th>15M CONFIRM</th><th>1H CONTEXT</th><th>5M EMA 20 / 50</th><th>15M EMA 20 / 50</th><th>1H EMA 20 / 50</th><th>5M RSI / ADX</th><th>CORE GATES</th></tr></thead><tbody>{scanRows.map(row => { const a=row.technicalAnalysis||{}, frames=a.timeframes||{}, fmt=v=>v==null||!Number.isFinite(Number(v))?'—':Number(v).toFixed(1), frameLabel=k=>frames[k]?.trend||'UNAVAILABLE'; return <tr key={row.symbol}><td><b>{row.symbol}</b></td><td className={row.side==='LONG'?'positive':row.side==='SHORT'?'negative':''}>{row.side||'—'}</td><td><b>{row.score==null?'—':row.score+'/100'}</b></td><td><span className={'timeframe-pill '+(frameLabel('5m')==='BULLISH'?'bull':frameLabel('5m')==='BEARISH'?'bear':'neutral')}>{frameLabel('5m')}</span></td><td><span className={'timeframe-pill '+(frameLabel('15m')==='BULLISH'?'bull':frameLabel('15m')==='BEARISH'?'bear':'neutral')}>{frameLabel('15m')}</span></td><td><span className={'timeframe-pill '+(frameLabel('1h')==='BULLISH'?'bull':frameLabel('1h')==='BEARISH'?'bear':'neutral')}>{frameLabel('1h')}</span></td><td>{fmt(frames['5m']?.ema20)} / {fmt(frames['5m']?.ema50)}</td><td>{fmt(frames['15m']?.ema20)} / {fmt(frames['15m']?.ema50)}</td><td>{fmt(frames['1h']?.ema20)} / {fmt(frames['1h']?.ema50)}</td><td>{fmt(frames['5m']?.rsi14)} / {fmt(frames['5m']?.adx14)}</td><td><span className={a.coreGatesPassed?'positive':'negative'}>{a.coreGatesPassed?'ALL PASS':'BLOCKED / N/A'}</span></td></tr>; })}</tbody></table></div>}

        {!!scanRows.length && <div className="technical-engine-details">{scanRows.map(row => {
          const analysis = row.technicalAnalysis;
          const perfectV2Score = row.scanStatus === 'QUALIFIED' && Number(row.score) === 100;
          if (!analysis) return <details key={row.symbol} className={'technical-engine-row' + (perfectV2Score ? ' v2-engine-perfect' : '')}><summary><b>{row.symbol}</b><span className="muted">Detailed analysis unavailable · {row.label || row.scanStatus}</span></summary><p>{(row.rejectionReasons || []).join(' ') || 'Insufficient validated candle history.'}</p></details>;
          const metric = analysis.metrics || {};
          const fmt = value => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toFixed(2);
          return <details key={row.symbol} className={'technical-engine-row' + (perfectV2Score ? ' v2-engine-perfect' : '')}>
            <summary><b>{row.symbol}{perfectV2Score && <span className="perfect-score-tag">100/100 · ALL CHECKS PASS</span>}</b><span>{row.side} · {row.score}/100</span><span>Entry {row.entryQualityScore}/100</span><span>5m {analysis.timeframes?.['5m']?.trend || '—'}</span><span>15m {analysis.timeframes?.['15m']?.trend || '—'}</span><span>1h {analysis.timeframes?.['1h']?.trend || '—'}</span></summary>
            <div className="technical-engine-grid">
              {analysis.categories?.map(item => <div key={item.name}><small>{item.name.toUpperCase()}</small><b>{row.side === 'SHORT' ? item.short : item.long}/{item.weight}</b></div>)}
            </div>
            <div className="indicator-section-heading"><b>Trend indicators · used in signal prediction</b><span>Values and direction are evaluated across 5m, 15m and 1h. Hover or focus the ⓘ icon for an explanation.</span></div>
            <div className="technical-engine-grid metrics indicator-metrics">
              <div><small>EMA 9 <button type="button" className="indicator-info" title="9-period Exponential Moving Average. Tracks fast price momentum; price and EMA stacking help determine short-term direction." aria-label="EMA 9 information">i</button></small><b>5m {fmt(analysis.timeframes?.['5m']?.ema9)} · 15m {fmt(analysis.timeframes?.['15m']?.ema9)} · 1h {fmt(analysis.timeframes?.['1h']?.ema9)}</b></div>
              <div><small>EMA 20 <button type="button" className="indicator-info" title="20-period Exponential Moving Average. Represents the short-term trend and is compared with faster and slower EMAs." aria-label="EMA 20 information">i</button></small><b>5m {fmt(analysis.timeframes?.['5m']?.ema20)} · 15m {fmt(analysis.timeframes?.['15m']?.ema20)} · 1h {fmt(analysis.timeframes?.['1h']?.ema20)}</b></div>
              <div><small>EMA 50 <button type="button" className="indicator-info" title="50-period Exponential Moving Average. Represents the medium-term trend; its relationship with EMA 20 and price helps assess trend structure." aria-label="EMA 50 information">i</button></small><b>5m {fmt(analysis.timeframes?.['5m']?.ema50)} · 15m {fmt(analysis.timeframes?.['15m']?.ema50)} · 1h {fmt(analysis.timeframes?.['1h']?.ema50)}</b></div>
              <div><small>EMA 100 <button type="button" className="indicator-info" title="100-period Exponential Moving Average. Adds an intermediate trend filter. It contributes when enough completed candles exist on that timeframe." aria-label="EMA 100 information">i</button></small><b>5m {fmt(analysis.timeframes?.['5m']?.ema100)} · 15m {fmt(analysis.timeframes?.['15m']?.ema100)} · 1h {fmt(analysis.timeframes?.['1h']?.ema100)}</b></div>
              <div><small>EMA 200 <button type="button" className="indicator-info" title="200-period Exponential Moving Average. Represents the longer-term trend. It contributes when at least 200 completed candles are available on that timeframe." aria-label="EMA 200 information">i</button></small><b>5m {fmt(analysis.timeframes?.['5m']?.ema200)} · 15m {fmt(analysis.timeframes?.['15m']?.ema200)} · 1h {fmt(analysis.timeframes?.['1h']?.ema200)}</b></div>
              <div><small>SUPERTREND 10,3 <button type="button" className="indicator-info" title="ATR-based trend-following overlay using period 10 and multiplier 3. Its bullish/bearish direction contributes 25% of each timeframe's trend points." aria-label="Supertrend information">i</button></small><b>5m {analysis.timeframes?.['5m']?.supertrend?.direction || '—'} · 15m {analysis.timeframes?.['15m']?.supertrend?.direction || '—'} · 1h {analysis.timeframes?.['1h']?.supertrend?.direction || '—'}</b></div>
              <div><small>ADX 14 <button type="button" className="indicator-info" title="Average Directional Index measures trend strength, not direction. ADX at or above 20 confirms sufficient trend strength for the DI directional component." aria-label="ADX information">i</button></small><b>5m {fmt(analysis.timeframes?.['5m']?.adx14)} · 15m {fmt(analysis.timeframes?.['15m']?.adx14)} · 1h {fmt(analysis.timeframes?.['1h']?.adx14)}</b></div>
              <div><small>+DI / -DI <button type="button" className="indicator-info" title="Positive and Negative Directional Indicators compare upward and downward movement. +DI above -DI is bullish; -DI above +DI is bearish. Used with ADX ≥ 20." aria-label="Directional indicators information">i</button></small><b>5m {fmt(analysis.timeframes?.['5m']?.plusDI14)} / {fmt(analysis.timeframes?.['5m']?.minusDI14)} · 15m {fmt(analysis.timeframes?.['15m']?.plusDI14)} / {fmt(analysis.timeframes?.['15m']?.minusDI14)} · 1h {fmt(analysis.timeframes?.['1h']?.plusDI14)} / {fmt(analysis.timeframes?.['1h']?.minusDI14)}</b></div>
              <div><small>EMA ALIGNMENT <button type="button" className="indicator-info" title="The engine checks price versus EMA 9, EMA stacking through 20/50 and the available 100/200 averages. Missing long-period averages are excluded rather than treated as a pass." aria-label="EMA alignment information">i</button></small><b>5m {analysis.timeframes?.['5m']?.emaAlignment || '—'} · 15m {analysis.timeframes?.['15m']?.emaAlignment || '—'} · 1h {analysis.timeframes?.['1h']?.emaAlignment || '—'}</b></div>
              <div><small>SMA 20 / 50 / 200</small><b>{fmt(metric.sma?.[20])} / {fmt(metric.sma?.[50])} / {fmt(metric.sma?.[200])}</b></div>
              <div><small>ICHIMOKU TENKAN / KIJUN</small><b>{fmt(metric.ichimoku?.tenkan)} / {fmt(metric.ichimoku?.kijun)} · CLOUD {metric.ichimoku?.cloud || '—'}</b></div>
              <div><small>ATR 14 / ATR %</small><b>{fmt(metric.atr14)} / {fmt(metric.atrPct)}%</b></div>
              <div><small>SUPERTREND</small><b>{metric.supertrend?.direction || '—'} · {fmt(metric.supertrend?.value)}</b></div>
              <div><small>STOCH RSI K / D</small><b>{fmt(metric.stochasticRsi?.k)} / {fmt(metric.stochasticRsi?.d)}</b></div>
              <div><small>ROC 10 / MOMENTUM 10</small><b>{fmt(metric.roc10)}% / {fmt(metric.momentum10)}</b></div>
              <div><small>WILLIAMS %R</small><b>{fmt(metric.williamsR14)}</b></div>
              <div><small>VWAP SLOPE / DISTANCE</small><b>{fmt(metric.vwapSlopePct)}% / {fmt(metric.vwapDistanceAtr)} ATR</b></div>
              <div><small>RELATIVE VOLUME / EXPANSION</small><b>{fmt(metric.relativeVolume)}× / {fmt(metric.volumeExpansion)}×</b></div>
              <div><small>ADX / +DI / -DI</small><b>{fmt(metric.adx14)} / {fmt(metric.plusDI14)} / {fmt(metric.minusDI14)}</b></div>
              <div><small>BOLLINGER WIDTH</small><b>{fmt(metric.bollingerBandwidthPct)}%</b></div>
              <div><small>KELTNER CHANNELS</small><b>{fmt(metric.keltner?.lower)} / {fmt(metric.keltner?.middle)} / {fmt(metric.keltner?.upper)}</b></div>
              <div><small>HISTORICAL VOLATILITY 20</small><b>{fmt(metric.historicalVolatility20)}%</b></div>
              <div><small>ACCUMULATION / DISTRIBUTION</small><b>{fmt(metric.adLine)}</b></div>
              <div><small>RS VS NIFTY</small><b>{fmt(metric.relativeStrengthVsNiftyPct)}%</b></div>
              <div><small>OPENING RANGE</small><b>{metric.openingRange?.breakout || '—'} · {fmt(metric.openingRange?.high)} / {fmt(metric.openingRange?.low)}</b></div>
              <div><small>RSI DIVERGENCE</small><b>{metric.divergence || '—'}</b></div>
              <div><small>CANDLE PATTERN / CCI</small><b>{metric.candlePattern || '—'} / {fmt(metric.cci20)}</b></div>
              <div><small>PREVIOUS DAY H / L</small><b>{fmt(metric.previousDay?.high)} / {fmt(metric.previousDay?.low)}</b></div>
              <div><small>SWING SUPPORT / RESISTANCE</small><b>{fmt(metric.supportResistance?.support)} / {fmt(metric.supportResistance?.resistance)}</b></div>
              <div><small>SECTOR TREND</small><b>{metric.sectorTrend || '—'}</b></div>
            </div>
            <div className="technical-engine-grid metrics">
              <div><small>CORE GATES</small><b>{analysis.coreGatesPassed ? 'ALL PASS' : 'BLOCKED'}</b></div>
              {Object.entries(analysis.coreGates || {}).map(([name, gate]) => <div key={name}><small>{name.replaceAll(/([A-Z])/g,' $1').toUpperCase()}</small><b className={gate.passed ? 'positive' : 'negative'}>{gate.passed ? 'PASS' : 'FAIL'}</b></div>)}
              <div><small>TECHNICAL ENGINE</small><b>{row.qualification?.technicalPassed ? 'PASS' : 'FAIL'}</b></div>
              <div><small>MINIMUM SCORE</small><b>{row.qualification?.scorePassed ? 'PASS' : 'FAIL'} · {row.score ?? '—'}/{row.qualification?.minimumScore ?? tradingSettings.minSignalScore}</b></div>
              <div><small>ENTRY QUALITY</small><b>{row.qualification?.entryQualityPassed ? 'PASS' : 'FAIL'} · {row.qualification?.entryQualityScore ?? '—'}/100</b></div>
              <div><small>RELATIVE VOLUME</small><b>{row.qualification?.volumePassed ? 'PASS' : 'FAIL'} · {fmt(row.qualification?.volumeRatio)}× / {fmt(row.qualification?.minimumVolumeRatio)}×</b></div>
              <div><small>MARKET GATE</small><b>{!row.qualification?.marketGateApplicable ? 'NOT APPLICABLE' : row.qualification?.marketGatePassed ? 'PASS' : 'BLOCKED'}</b></div>
              <div><small>FRESH QUOTE</small><b>{row.qualification?.quotePassed ? 'PASS' : 'FAIL'} · {row.qualification?.quoteQuality || 'MISSING'}</b></div>
            </div>
            {(row.rejectionReasons || []).length > 0 && <div className="technical-engine-rejections"><b>Rejection reasons · {(row.rejectionCategories || []).join(' / ') || 'TECHNICAL'}</b>{row.rejectionReasons.map((reason, i) => <span key={i}>• {reason}</span>)}</div>}
            {row.ai && <div className="technical-engine-rejections"><b>AI shadow diagnostics · {row.ai.status || 'UNKNOWN'}</b><span>Target-before-stop: {row.ai.targetBeforeStopProbability == null ? (row.ai.probabilityStatus || 'NOT AVAILABLE') : (Number(row.ai.targetBeforeStopProbability)*100).toFixed(1)+'%'}</span><span>Regime: {row.ai.regime?.label || row.ai.regime?.status || 'NOT RUN'} · {row.ai.regime?.status || ''}</span><span>Anomaly: {row.ai.anomaly?.status || 'NOT RUN'}{row.ai.anomaly?.flag == null ? '' : row.ai.anomaly.flag ? ' · flagged' : ' · normal'}</span><span>News: {row.ai.newsSentiment?.status==='AVAILABLE' ? row.ai.newsSentiment.label : (row.ai.stockmunchStatus || row.ai.newsSentiment?.status || 'NOT RUN')} · {row.ai.newsSentiment?.status || 'NOT RUN'}</span></div>}
          </details>;
        })}</div>}

        <div className="market-subheading"><b>Technical signals</b><span>{signals.length} candidates {signalUpdatedAt ? '· Updated ' + dateTime(signalUpdatedAt) : ''}</span></div>
        {signals.length === 0 && <div className="empty-state compact-empty"><b>No qualified signals yet</b><span>Signals need sufficient candle history, technical agreement and a fresh broker quote.</span></div>}
        {signals.length > 0 && <div className="table-wrap"><table><thead><tr><th>SYMBOL</th><th>DIRECTION</th><th>SCORE</th><th>ENTRY REF.</th><th>STOP</th><th>TARGET</th><th>R:R</th><th>AI P(T&gt;S)</th><th>NEWS</th><th>QUOTE</th></tr></thead><tbody>{signals.map(signal => <tr key={signal.symbol}><td><b>{signal.symbol}</b><small className="subcell">{signal.label}</small></td><td className={signal.side === 'LONG' ? 'positive' : 'negative'}>{signal.side}</td><td>{signal.score}/100</td><td>{money(signal.entryReference)}</td><td>{money(signal.stopLossReference)}</td><td>{money(signal.targetReference)}</td><td>{signal.riskReward}</td><td>{signal.ai?.targetBeforeStopProbability == null ? '—' : (Number(signal.ai.targetBeforeStopProbability)*100).toFixed(1)+'%'}</td><td>{signal.ai?.newsSentiment?.label || '—'}</td><td>{signal.quoteQuality}</td></tr>)}</tbody></table></div>}
        <details className="market-quotes-card"><summary className="market-subheading quote-heading"><b>Market quotes</b><span>{market?.provider || 'Waiting for Kotak session'} · {sortedInstruments.length} instruments</span></summary>
        {!market && <div className="empty-state compact-empty"><b>No market snapshot loaded</b><span>Connect Kotak Neo to load verified quotes. The instrument setup is managed in Advanced Settings.</span></div>}
        {market && <><div className="meta-line">Last broker response: {dateTime(market.receivedAt)} · Source: {market.source} · Select a heading to sort</div><div className="table-wrap"><table><thead><tr><th><button className="sort-heading" onClick={()=>changeStockSort('symbol')}>INSTRUMENT {stockSort.key==='symbol'?(stockSort.direction==='asc'?'↑':'↓'):''}</button></th><th><button className="sort-heading" onClick={()=>changeStockSort('ltp')}>LTP {stockSort.key==='ltp'?(stockSort.direction==='asc'?'↑':'↓'):''}</button></th><th>CHANGE</th><th><button className="sort-heading" onClick={()=>changeStockSort('changePercent')}>CHANGE % {stockSort.key==='changePercent'?(stockSort.direction==='asc'?'↑':'↓'):''}</button></th><th>OPEN</th><th>HIGH</th><th>LOW</th><th><button className="sort-heading" onClick={()=>changeStockSort('volume')}>VOLUME {stockSort.key==='volume'?(stockSort.direction==='asc'?'↑':'↓'):''}</button></th><th>SOURCE TIME</th><th>QUALITY</th></tr></thead><tbody>{sortedInstruments.map(item => { const q=item.quote; return <tr key={item.symbol}><td><b>{item.name}</b><small className="subcell">{item.symbol}</small></td><td>{money(q?.ltp)}</td><td className={Number(q?.change)>=0?'positive':'negative'}>{money(q?.change)}</td><td className={Number(q?.changePercent)>=0?'positive':'negative'}>{q?.changePercent==null?'—':(q.changePercent>0?'+':'')+Number(q.changePercent).toFixed(2)+'%'}</td><td>{money(q?.ohlc?.open)}</td><td>{money(q?.ohlc?.high)}</td><td>{money(q?.ohlc?.low)}</td><td>{money(q?.volume)}</td><td>{dateTime(q?.sourceTimestamp)}</td><td><span className={q?.tradableForSignals?'status-open':'status-closed'}>{q?.dataQuality || 'NO QUOTE'}</span></td></tr>; })}</tbody></table></div></>}
        </details>
      </section>

      <section className="lower-grid">
        <section className="panel positions-panel" id="positions">
          <div className="panel-heading" onClick={event => { if (event.target.closest("button,a,input,select")) return; event.currentTarget.parentElement.classList.toggle("is-collapsed"); }}><div><span className="eyebrow">PAPER LEDGER</span><h2>Open positions</h2><p>{openTrades.length} open paper positions · {trades.length} total trades · Auto square-off 3:40 PM IST</p></div><div className="positions-heading-actions"><span className="tag green">SIMULATED</span><button type="button" className="exit-all-button" onClick={exitAllPaperTrades} disabled={!openTrades.length || exitAllBusy || !!exitingTradeId}>{exitAllBusy ? "Exiting…" : "Exit all trades"}</button></div></div>
          <div className="table-wrap"><table><thead><tr><th>SYMBOL</th><th>ORDER SIDE</th><th>SIGNAL SCORE</th><th>RSI</th><th>ADX</th><th>REL. VOL.</th><th>ENTRY</th><th>QTY</th><th>STOP</th><th>TARGET</th><th>P&amp;L</th><th>P&amp;L %</th><th>ACTION</th></tr></thead><tbody>{openTrades.map(t=>{const currentPnl=openPnlFor(t);const currentPct=openPnlPctFor(t);return <tr key={t.id}><td><b>{t.symbol}</b><small className="subcell">{t.signalLabel || (t.signalScore == null ? 'MANUAL / NO SIGNAL SNAPSHOT' : 'TECHNICAL SIGNAL')}</small></td><td className={t.signalSide==='LONG'?'positive':t.signalSide==='SHORT'?'negative':''}>{t.side}{t.signalSide ? <small className="subcell">{t.signalSide}</small> : null}</td><td>{t.signalScore == null ? 'N/A' : <b className={Number(t.signalScore)>=Number(tradingSettings.minSignalScore)?'positive':'muted'}>{t.signalScore}/100</b>}</td><td>{t.signalIndicators?.rsi14 == null ? '—' : Number(t.signalIndicators.rsi14).toFixed(1)}</td><td>{t.signalIndicators?.adx14 == null ? '—' : Number(t.signalIndicators.adx14).toFixed(1)}</td><td>{t.signalVolumeRatio == null ? '—' : Number(t.signalVolumeRatio).toFixed(2)+'×'}</td><td>₹{money(t.entry)}</td><td>{t.quantity}</td><td>₹{money(t.stopLoss)}</td><td>₹{money(t.target)}</td><td className={currentPnl==null?'muted':currentPnl>=0?'positive':'negative'}>{currentPnl==null?'—':'₹'+money(currentPnl)}</td><td className={currentPct==null?'muted':currentPct>=0?'positive':'negative'}>{currentPct==null?'—':(currentPct>0?'+':'')+currentPct.toFixed(2)+'%'}</td><td><button type="button" className="exit-trade-button" onClick={()=>exitPaperTrade(t)} disabled={exitAllBusy || !!exitingTradeId}>{exitingTradeId===t.id?'Exiting…':'Exit trade'}</button></td></tr>;})}</tbody></table></div>
          {!trades.length && <div className="empty-state compact-empty"><b>No paper trades yet</b><span>Start paper trading to populate positions. Live broker positions are not shown in this ledger.</span></div>}
          {exitMessage && <div className="exit-message">{exitMessage}</div>}<p className="form-hint">P&amp;L is mark-to-market against the latest verified Kotak quote. Positions remaining open are automatically squared off at 3:40 PM IST; if a fresh quote is unavailable, the system retries rather than inventing an exit price. This panel manages paper positions only.</p>
        </section>
        <section className="panel performance-panel" id="performance"><div className="panel-heading" onClick={event => { if (event.target.closest("button,a,input,select")) return; event.currentTarget.parentElement.classList.toggle("is-collapsed"); }}><div><span className="eyebrow">PERFORMANCE</span><h2>Performance overview</h2><p>Filter past and current paper-trading performance by date range.</p></div></div>
                  <div className="analytics-toolbar"><div><b>Trading analytics</b><span>Closed-trade history plus mark-to-market for open paper positions.</span></div><select value={analyticsRange} onChange={e=>setAnalyticsRange(e.target.value)}><option value="TODAY">Today</option><option value="7D">Last 7 days</option><option value="30D">Last 30 days</option><option value="ALL">All history</option></select></div>
          <div className="analytics-kpis">
            <div><small>REALIZED P&amp;L</small><b className={analyticsRealized>=0?'positive':'negative'}>₹{money(analyticsRealized)}</b></div>
            <div><small>OPEN P&amp;L (EST.)</small><b className={analyticsUnrealized>=0?'positive':'negative'}>₹{money(analyticsUnrealized)}</b></div>
            <div><small>COMBINED P&amp;L</small><b className={analyticsRealized+analyticsUnrealized>=0?'positive':'negative'}>₹{money(analyticsRealized+analyticsUnrealized)}</b></div>
            <div><small>WIN RATE</small><b>{analyticsWinRate==null?'—':analyticsWinRate+'%'}</b></div>
            <div><small>PROFIT FACTOR</small><b>{analyticsProfitFactor}</b></div>
            <div><small>MAX DRAWDOWN</small><b className="negative">₹{money(maxDrawdown)}</b></div>
            <div><small>CLOSED TRADES</small><b>{analyticsClosed.length}</b></div>
            <div><small>OPEN POSITIONS</small><b>{analyticsOpen.length}</b></div>
          </div>
          <div className="analytics-table-wrap"><table><thead><tr><th>DATE</th><th>SYMBOL</th><th>SIDE</th><th>SIGNAL SCORE</th><th>RSI</th><th>ADX</th><th>ENTRY</th><th>EXIT</th><th>QTY</th><th>REALIZED P&amp;L</th><th>EXIT REASON</th></tr></thead><tbody>{analyticsClosed.slice().sort((a,b)=>Date.parse(b.closedAt||b.createdAt)-Date.parse(a.closedAt||a.createdAt)).map(t=><tr key={t.id}><td>{dateTime(t.closedAt||t.createdAt)}</td><td>{t.symbol}</td><td>{t.side}</td><td>{t.signalScore == null ? 'N/A' : t.signalScore+'/100'}</td><td>{t.signalIndicators?.rsi14 == null ? '—' : Number(t.signalIndicators.rsi14).toFixed(1)}</td><td>{t.signalIndicators?.adx14 == null ? '—' : Number(t.signalIndicators.adx14).toFixed(1)}</td><td>₹{money(t.entry)}</td><td>₹{money(t.exit)}</td><td>{t.quantity}</td><td className={Number(t.pnl)>=0?'positive':'negative'}>₹{money(t.pnl)}</td><td>{t.exitReason||'MANUAL'}</td></tr>)}</tbody></table>{!analyticsClosed.length&&<div className="empty-state compact-empty">No closed trades in this date range yet.</div>}</div>
          <div className="market-subheading"><b>Daily realized P&amp;L</b><span>Up to 14 recent trading days in selected range</span></div>
          <div className="analytics-table-wrap"><table><thead><tr><th>TRADING DATE</th><th>CLOSED TRADES</th><th>NET P&amp;L</th></tr></thead><tbody>{dailyPerformance.map(([day,value])=><tr key={day}><td>{day}</td><td>{analyticsClosed.filter(t=>new Date(t.closedAt||t.createdAt).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})===day).length}</td><td className={value>=0?'positive':'negative'}>₹{money(value)}</td></tr>)}</tbody></table>{!dailyPerformance.length&&<div className="empty-state compact-empty">Daily results will appear after trades are closed.</div>}</div>

        </section>
      </section>
      <footer><span>KOTAK NEO API · NO SYNTHETIC MARKET DATA</span><span>{tradingConfig?.session?.mode === 'LIVE' && tradingConfig?.session?.running ? 'LIVE STRATEGY ACTIVE' : 'LIVE EXECUTION DISARMED'}</span><span>Last refresh: {dateTime(lastRefresh)}</span></footer>
    </main>
  </div>;
}
function Stat({label,value,detail}) { return <div className="stat-card"><div className="stat-top">{label}</div><strong>{value}</strong><small>{detail}</small></div>; }
function CandleChart({ candles, loading, error }) {
  if (loading && !candles.length) return <div className="chart-empty">Loading validated Kotak candles…</div>;
  if (error) return <div className="chart-empty">{error}</div>;
  if (!candles.length) return <div className="chart-empty">No historical candles returned for this instrument and interval.</div>;
  const width=760, height=250, pad=18;
  const min=Math.min(...candles.map(c=>c.low)), max=Math.max(...candles.map(c=>c.high));
  const range=max-min || 1, slot=(width-pad*2)/candles.length, body=Math.max(2,Math.min(9,slot*.58));
  const y=value=>pad+(max-value)/range*(height-pad*2);
  return <div className="candle-chart"><svg viewBox={'0 0 '+width+' '+height} role="img" aria-label="Kotak Neo historical candlestick chart">
    {[0,1,2,3,4].map(i=><g key={i}><line x1={pad} x2={width-pad} y1={pad+i*(height-pad*2)/4} y2={pad+i*(height-pad*2)/4} stroke="#243349" strokeDasharray="3 5"/><text x={pad} y={pad+i*(height-pad*2)/4-4} fill="#73849b" fontSize="10">{(max-i*range/4).toFixed(2)}</text></g>)}
    {candles.map((c,i)=>{const x=pad+i*slot+slot/2, up=c.close>=c.open, top=y(Math.max(c.open,c.close)), bottom=y(Math.min(c.open,c.close)); return <g key={String(c.time)+i}><line x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} stroke={up?'#28d6a0':'#f06e83'} strokeWidth="1.4"/><rect x={x-body/2} y={top} width={body} height={Math.max(2,bottom-top)} rx="1" fill={up?'#28d6a0':'#f06e83'}/></g>;})}
  </svg></div>;
}
