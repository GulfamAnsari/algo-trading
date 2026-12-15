# Algo Trading Workbench

Local-first React + Node.js intraday market-data and paper-trading workbench.

## Current safety status

- **Market data source: Kotak Neo API only.** There is no generated/demo-price fallback.
- **Trading: paper by default.** Live MIS limit entries, a gated automatic signal runner, broker order reconciliation and broker-side SL-M protective-order submission are implemented as guarded capabilities. All live execution remains disabled by default and requires server opt-in plus a 15-minute arm.
- Quotes without a valid source timestamp, valid LTP and valid OHLC are marked ineligible for signals.
- `/api/signals` now fetches Kotak 5-minute historical candles for configured instruments, validates/sorts/deduplicates candles, calculates technical scores and requires a fresh Kotak quote before returning an executable candidate. This is a deterministic technical filter, not a validated predictive strategy.
- The dashboard includes a strategy control center: choose Paper or Live, NIFTY 50 / NIFTY 100 / Custom, and a 0.1%–5% stop-loss. The target is derived at 1.5R. Paper mode automatically simulates eligible signal entries and monitors exits on the server while the session is running. Entries are restricted to weekdays 09:20–15:00 IST.
- NIFTY 50 and NIFTY 100 constituent CSVs are imported from the official NSE Indices download endpoints and mapped against the Kotak NSE cash scrip master. The dashboard's **Sync NIFTY lists** action refreshes both sources. Unmapped symbols are excluded; the displayed count is the number successfully mapped to Kotak instruments.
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
  {"symbol":"RELIANCE","name":"Reliance Industries","sector":"Energy","neoSymbol":"nse_cm|<pSymbol-from-scrip-master>","universes":["NIFTY50","NIFTY100"]}
]
```

The example placeholder is not a valid instrument; replace it with the real scrip-master value. For a custom watchlist, omit `universes` or use an empty array. Normally, use **Sync NIFTY lists** in the dashboard to maintain index memberships automatically; those imported constituents are merged with the instruments in `.env`.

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
- `GET /api/signals?universe=NIFTY50|NIFTY100|CUSTOM` — generates 5-minute technical candidates for the selected mapped universe.
- `POST /api/trading/universes/refresh` — refreshes Kotak scrip master and imports official NIFTY 50 / NIFTY 100 constituents.
- `GET /api/trading/config` — returns available universes, mapped instrument counts and current session.
- `POST /api/trading/session/start` — starts `{ "mode":"PAPER|LIVE", "universe":"NIFTY50|NIFTY100|CUSTOM", "stopLossPct":1 }`.
- `POST /api/trading/session/stop` — stops the strategy runner. It does not close existing live positions.
- `POST /api/paper/orders` creates a simulated entry at the verified Kotak LTP; `POST /api/paper/trades/:id/close` closes a paper trade.
- `GET /api/live/status`, `POST /api/live/arm`, `POST /api/live/disarm` — explicit short-lived live execution gate.
- `POST /api/live/auto/run` — runs one gated signal scan and submits at most one qualifying MIS entry; the server scheduler repeats at five-minute intervals only when both live arming and `KOTAK_NEO_AUTO_EXECUTION=true` are active.
- `POST /api/live/reconcile` — reconciles broker order-book fills and submits an SL-M order for newly recognized filled quantity; `GET /api/live/positions` shows persisted live position/protection state.
- `POST /api/live/orders` — manually submits a Kotak Neo MIS LIMIT order after fresh-quote and risk validation; `GET /api/live/orders` and `GET /api/live/trades` read broker books; `POST /api/live/orders/:id/cancel` requests cancellation.

### Trading modes and live execution gate

Live orders are **off by default**. To expose the guarded endpoints, set `KOTAK_NEO_LIVE_ORDERS=true`, `KOTAK_NEO_AUTO_EXECUTION=true` (only if automatic entries are intended), and `KOTAK_NEO_MAX_ORDER_VALUE=25000` in the private server `.env`, restart the server, authenticate, then arm with the exact phrase:

```bash
curl -X POST http://localhost:4000/api/live/arm \\
  -H 'Content-Type: application/json' \\
  -d '{"confirmation":"I UNDERSTAND LIVE ORDERS"}'
```

The arm expires after 15 minutes and resets on restart. Disarm immediately with `POST /api/live/disarm`. `POST /api/live/orders` expects `{ "symbol":"RELIANCE", "side":"BUY", "stopLoss": 1400, "target": 1450 }`; entry is fetched from Kotak, position size is risk-calculated, and a limit order is submitted. The API response is only an order-submission acknowledgement, **not a fill confirmation**. Check the Kotak order book. After broker order-book reconciliation recognizes a positive filled quantity, the service submits a separate MIS SL-M order at the stored stop-loss trigger and persists the protective order ID in `live-positions.json`. It does not submit a broker-side target/OCO leg. The order-book filled-quantity mapping must be verified against the exact live Kotak account response before enabling this workflow.

**Do not enable unattended real-money trading.** Live mode requires both `KOTAK_NEO_LIVE_ORDERS=true` and `KOTAK_NEO_AUTO_EXECUTION=true`, plus the explicit 15-minute arm confirmation in the UI. Paper mode is the default and does not send broker orders. The scheduler runs in-process and stops when Node stops. Target exits/OCO cancellation and end-of-day square-off are not automated. Broker-side SL-M protection is attempted only after reconciliation recognizes a filled quantity; verify every stop order in Kotak. Live mode is not production-ready.

## Production blockers before real-money use

This repository is not certified production-ready. It still needs a new-feed WebSocket client and binary decoder, reconnect/heartbeat/subscription tests, instrument-master downloader/parser with versioning, market calendar and candle aggregation, multi-timeframe data validation, persistent database and migrations, authentication/authorization, CSRF/rate limiting, audit logging, backups, observability, load/failure testing, strategy backtests with realistic costs/slippage, broker order lifecycle field verification, robust idempotency/restart recovery for in-flight SL-M submissions, target/OCO management, kill switch, static-IP setup, and regulatory/broker review. Live order placement must not be enabled until those are completed and independently tested.

## Official references

- Kotak Neo REST API: https://github.com/Kotak-Neo/Kotak-Neo
- Quotes: https://github.com/Kotak-Neo/Kotak-Neo/blob/main/docs/market-data-apis/quotes.md
- Historical data: https://github.com/Kotak-Neo/Kotak-Neo/blob/main/docs/market-data-apis/historical-data.md
- New market feed: https://github.com/Kotak-Neo/Kotak-Neo/blob/main/docs/market-data-apis/websocket.md


## AI intelligence service (shadow / paper only)

The optional Python service adds LightGBM (XGBoost fallback) target-before-stop classification, adaptive per-symbol market-regime inference, FinBERT financial-news sentiment, and adaptive Isolation Forest anomaly detection. The Node scanner attaches AI diagnostics to every scanned symbol with sufficient candle history. Regime and anomaly inference now run from rolling candle features without waiting for a labelled dataset; status values identify adaptive versus trained outputs. Target-before-stop probability remains unavailable until a chronologically ordered, properly labelled dataset is trained and validated. AI is annotation-only: it does not alter the technical score, eligibility, risk sizing or order execution.

Run separately:

```bash
cd ai-service
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8001
```

Set `AI_SERVICE_URL` in the Node server. In `ai-service/.env`, set `STOCKMUNCH_NEWS_URL=https://stockmunch.com/api/news` and `STOCKMUNCH_API_KEY` to a locally stored, rotated StockMunch Bearer token (never commit it or paste it into chat). See `ai-service/.env.example`. The adapter sends `from`, `to`, `limit`, `sort=published_at`, `order=desc`, and `page=1`; by default it requests the current India calendar day, caches for 60 seconds, and deduplicates headlines. `STOCKMUNCH_NEWS_LOOKBACK_DAYS` can be set from 1 to 7 and `STOCKMUNCH_NEWS_LIMIT` from 1 to 100. It accepts an array or an object containing news/articles/data/results; article fields include title/headline, summary/description/content and optional symbol/ticker. Confirm the actual response shape and symbol field names with a sanitized sample response. FinBERT loads on demand and may need to download model weights.

Train by uploading a chronologically ordered CSV to `POST /train` on port 8001 as multipart field `file`. Required columns are the ten feature fields emitted by the service plus `target_before_stop` (0/1). At least 500 rows and both classes are required. A chronological 80/20 holdout reports ROC-AUC and Brier score; Isolation Forest and HMM are trained in the same workflow. Create labels with realistic fees, taxes, slippage, gaps and a fixed forward horizon. Keep model artifacts in private `AI_MODEL_DIR`; do not commit datasets or model binaries.

`GET /api/ai/status` reports capability and readiness. The dashboard distinguishes adaptive regime/anomaly outputs from trained outputs, and shows why probability or news analysis is unavailable. If no StockMunch endpoint is configured, news is reported as unavailable rather than neutral. AI inference runs in shadow mode and cannot change technical qualification, risk sizing or order execution. Model outputs are research diagnostics, not proof of profitability; require walk-forward validation and paper evaluation before any live use.
