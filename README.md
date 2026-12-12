# Algo Trading Workbench

A local-first intraday research and paper-trading application built with React, Node.js and JSON-file persistence.

## Status

This is the initial foundation. The application defaults to **demo market data** and **paper trading**. It does not place live broker orders.

## Requirements

- Node.js 20.19+ (or 22.12+)
- npm 10+

## Run locally

```bash
npm install
npm run dev
```

Run the backend unit tests:

```bash
npm test
```

The Vite frontend runs at http://localhost:5173 and the API runs at http://localhost:4000.

## Modes

- **Demo data:** deterministic sample candles for UI and indicator testing. Demo values are not live prices.
- **Paper trading:** simulated orders and positions persisted under `server/data/`.
- **Live trading:** intentionally not implemented/enabled in this starter. Broker integration requires an approved provider, credentials, and additional safety controls.

## Initial capabilities

- NIFTY and sector-index watchlist scaffolding
- OHLCV candle model and multi-timeframe indicator calculations
- EMA, SMA, RSI, MACD, stochastic, CCI, VWAP, OBV, MFI, CMF, ATR, Bollinger Bands, Keltner Channels, ADX, Supertrend, pivots, Donchian channels, Parabolic SAR and Ichimoku
- Signal scoring scaffold
- Risk checks and paper-order lifecycle
- JSON persistence for settings, candles, signals, orders and trades

## Important

This is a software development and testing tool, not investment advice. Backtest and paper results are not evidence of future performance. Real execution is deliberately excluded until data quality, strategy validation, order handling, broker compliance and risk controls are reviewed.
