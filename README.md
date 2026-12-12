# Algo Trading Workbench

Local-first React + Node.js intraday market-data and paper-trading workbench.

## Current safety status

- **Market data source: Kotak Neo API only.** There is no generated/demo-price fallback.
- **Trading: paper by default.** Live MIS limit entries, a gated automatic signal runner, broker order reconciliation and broker-side SL-M protective-order submission are implemented as guarded capabilities. All live execution remains disabled by default and requires server opt-in plus a 15-minute arm.
- Quotes without a valid source timestamp, valid LTP and valid OHLC are marked ineligible for signals.
- `/api/signals` now fetches Kotak 5-minute historical candles for configured instruments, validates/sorts/deduplicates candles, calculates technical scores and requires a fresh Kotak quote before returning an executable candidate. This is a deterministic technical filter, not a validated predictive strategy.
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
- `GET /api/signals` — generates 5-minute technical candidates from Kotak historical candles and fresh live quotes; candidates are not automatically traded
- `POST /api/paper/orders` creates a simulated entry at the verified Kotak LTP; `POST /api/paper/trades/:id/close` closes a paper trade.
- `GET /api/live/status`, `POST /api/live/arm`, `POST /api/live/disarm` — explicit short-lived live execution gate.
- `POST /api/live/auto/run` — runs one gated signal scan and submits at most one qualifying MIS entry; the server scheduler repeats at five-minute intervals only when both live arming and `KOTAK_NEO_AUTO_EXECUTION=true` are active.
- `POST /api/live/reconcile` — reconciles broker order-book fills and submits an SL-M order for newly recognized filled quantity; `GET /api/live/positions` shows persisted live position/protection state.
- `POST /api/live/orders` — manually submits a Kotak Neo MIS LIMIT order after fresh-quote and risk validation; `GET /api/live/orders` and `GET /api/live/trades` read broker books; `POST /api/live/orders/:id/cancel` requests cancellation.

### Live execution gate (not automated strategy trading)

Live orders are **off by default**. To expose the guarded endpoints, set `KOTAK_NEO_LIVE_ORDERS=true`, `KOTAK_NEO_AUTO_EXECUTION=true` (only if automatic entries are intended), and `KOTAK_NEO_MAX_ORDER_VALUE=25000` in the private server `.env`, restart the server, authenticate, then arm with the exact phrase:

```bash
curl -X POST http://localhost:4000/api/live/arm \\
  -H 'Content-Type: application/json' \\
  -d '{"confirmation":"I UNDERSTAND LIVE ORDERS"}'
```

The arm expires after 15 minutes and resets on restart. Disarm immediately with `POST /api/live/disarm`. `POST /api/live/orders` expects `{ "symbol":"RELIANCE", "side":"BUY", "stopLoss": 1400, "target": 1450 }`; entry is fetched from Kotak, position size is risk-calculated, and a limit order is submitted. The API response is only an order-submission acknowledgement, **not a fill confirmation**. Check the Kotak order book. After broker order-book reconciliation recognizes a positive filled quantity, the service submits a separate MIS SL-M order at the stored stop-loss trigger and persists the protective order ID in `live-positions.json`. It does not submit a broker-side target/OCO leg. The order-book filled-quantity mapping must be verified against the exact live Kotak account response before enabling this workflow.

**Do not enable unattended real-money trading.** Automatic live entries remain disabled by default and require `KOTAK_NEO_AUTO_EXECUTION=true` in addition to the short-lived live arm. The NIFTY 50 constituent universe is not automatically populated, no continuous WebSocket feed exists, target exits/OCO cancellation are not automated, and positions are not automatically squared off. The scheduler runs in-process and stops when the Node process stops. The live endpoint is a guarded manual order-submission integration, not an end-to-end autonomous trading bot.

## Production blockers before real-money use

This repository is not certified production-ready. It still needs a new-feed WebSocket client and binary decoder, reconnect/heartbeat/subscription tests, instrument-master downloader/parser with versioning, market calendar and candle aggregation, multi-timeframe data validation, persistent database and migrations, authentication/authorization, CSRF/rate limiting, audit logging, backups, observability, load/failure testing, strategy backtests with realistic costs/slippage, broker order lifecycle field verification, robust idempotency/restart recovery for in-flight SL-M submissions, target/OCO management, kill switch, static-IP setup, and regulatory/broker review. Live order placement must not be enabled until those are completed and independently tested.

## Official references

- Kotak Neo REST API: https://github.com/Kotak-Neo/Kotak-Neo
- Quotes: https://github.com/Kotak-Neo/Kotak-Neo/blob/main/docs/market-data-apis/quotes.md
- Historical data: https://github.com/Kotak-Neo/Kotak-Neo/blob/main/docs/market-data-apis/historical-data.md
- New market feed: https://github.com/Kotak-Neo/Kotak-Neo/blob/main/docs/market-data-apis/websocket.md
