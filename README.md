# Algo Trading Workbench

Local-first React + Node.js intraday market-data and paper-trading workbench.

## Current safety status

- **Market data source: Kotak Neo API only.** There is no generated/demo-price fallback.
- **Trading: paper only.** Broker order placement is not implemented and live trading is disabled.
- Quotes without a valid source timestamp, valid LTP and valid OHLC are marked ineligible for signals.
- Signal generation remains blocked until historical candle ingestion, live-feed validation and backtesting are complete.
- Paper entries require a fresh, timestamp-validated Kotak Neo quote and use the broker LTP as the simulated fill. Paper exits are monitored while the dashboard is open; they trigger only on validated quotes crossing stop-loss or target.
- The NSE cash scrip master can be refreshed from Kotak Neo and searched in the dashboard. Search results expose the exact `pSymbol` / `neoSymbol` needed in the local watchlist configuration.
- JSON persistence is for local development and single-process use, not a multi-instance production database.

## Run

Requires Node.js 20.19+ or 22.12+.

```bash
npm install
cp .env.example .env
npm run dev
```

Frontend: http://localhost:5173
API: http://localhost:4000

## Kotak Neo setup

Fill `.env` locally. Do not commit API tokens, TOTP seeds, MPINs, or session tokens.

`KOTAK_NEO_INSTRUMENTS` must be a JSON array. Stock `neoSymbol` values must use the exact `pSymbol` from the Kotak scrip master; index names must be exact and case-sensitive. Example:

```json
[
  {"symbol":"NIFTY50","name":"Nifty 50","sector":"Index","neoSymbol":"nse_cm|Nifty 50"},
  {"symbol":"RELIANCE","name":"Reliance Industries","sector":"Energy","neoSymbol":"nse_cm|<pSymbol-from-scrip-master>"}
]
```

The example placeholder is not a valid instrument; replace it with the real scrip-master value.

Authenticate locally:

```bash
curl -X POST http://localhost:4000/api/kotak/login \
  -H "Content-Type: application/json" \
  -d '{"totp":"CURRENT_6_DIGIT_TOTP","mpin":"YOUR_6_DIGIT_MPIN"}'
```

Never send TOTP/MPIN to ChatGPT or store them in source control.

## API

- `GET /api/health`
- `GET /api/kotak/status`
- `POST /api/kotak/login`
- `GET /api/kotak/instruments`
- `POST /api/kotak/instruments/refresh` — downloads and stores the current NSE cash scrip master
- `GET /api/kotak/instruments/search?q=RELIANCE` — searches the cached master
- `POST /api/paper/monitor` — checks open paper trades for stop-loss/target exits using fresh Kotak quotes
- `POST /api/kotak/quotes` — returns normalized Kotak quotes with source-time/freshness validation
- `POST /api/kotak/historical` — normalizes Kotak's positional OHLCV candle rows
- `GET /api/market/universe` — only instruments explicitly configured from the scrip master
- `GET /api/market/:symbol`
- `GET /api/signals` — deliberately disabled until timestamped live/historical data is validated
- `POST /api/paper/orders` creates a simulated entry at the verified Kotak LTP; `POST /api/paper/trades/:id/close` closes a paper trade. Both remain paper-only.

## Production blockers before real-money use

This repository is not certified production-ready. It still needs a new-feed WebSocket client and binary decoder, reconnect/heartbeat/subscription tests, instrument-master downloader/parser with versioning, market calendar and candle aggregation, multi-timeframe data validation, persistent database and migrations, authentication/authorization, CSRF/rate limiting, audit logging, backups, observability, load/failure testing, strategy backtests with realistic costs/slippage, broker order lifecycle reconciliation, idempotency, kill switch, static-IP setup, and regulatory/broker review. Live order placement must not be enabled until those are completed and independently tested.

## Official references

- Kotak Neo REST API: https://github.com/Kotak-Neo/Kotak-Neo
- Quotes: https://github.com/Kotak-Neo/Kotak-Neo/blob/main/docs/market-data-apis/quotes.md
- Historical data: https://github.com/Kotak-Neo/Kotak-Neo/blob/main/docs/market-data-apis/historical-data.md
- New market feed: https://github.com/Kotak-Neo/Kotak-Neo/blob/main/docs/market-data-apis/websocket.md
