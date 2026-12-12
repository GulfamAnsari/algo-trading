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

## Kotak Neo integration (market-data foundation)

The first Kotak Neo adapter is scaffolded for:
- TOTP login followed by MPIN validation (session kept in Node memory)
- Instrument-master file-path lookup
- Multi-instrument quote requests
- Historical OHLCV candles

Configure credentials locally:

```bash
cp .env.example .env
```

Fill `KOTAK_NEO_API_TOKEN`, `KOTAK_NEO_MOBILE` and `KOTAK_NEO_UCC` in `.env`. Never commit this file or share API tokens, TOTP seeds, MPINs or session tokens. The login endpoint accepts the current six-digit TOTP and MPIN in the request body; they are not persisted.

API routes:
- `GET /api/kotak/status`
- `POST /api/kotak/login` with `{ "totp": "123456", "mpin": "123456" }`
- `GET /api/kotak/instruments`
- `POST /api/kotak/quotes` with `{ "instruments": ["nse_cm|Nifty 50", "nse_cm|<pSymbol>"] }`
- `POST /api/kotak/historical` with `{ "exchange": "nse_cm", "token": "<instrument token>", "fromDate": "YYYY-MM-DD", "toDate": "YYYY-MM-DD", "interval": "5min" }`

Historical intervals and maximum date ranges follow Kotak Neo's published API reference. Quote, historical and instrument-master calls use the API access token. A completed login session is currently used to obtain the account's post-login base URL.

**Not yet included:** binary market-data WebSocket decoding, streaming order/position updates, broker order placement, modifications or cancellations. Live orders remain disabled by design. Kotak Neo's current retail algo guidance states that order execution requires a whitelisted static IP and a session created from that same IP; verify your account's current requirements before any live execution.
