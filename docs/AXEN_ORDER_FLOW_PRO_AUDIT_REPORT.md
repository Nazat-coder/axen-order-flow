# AXEN ORDER FLOW PRO — Product & Engineering Audit

**তারিখ:** 28 November 2026
**Scope:** বর্তমান React/Vite platform, FastAPI backend, Binance public feeds, MT5 connector, chart/order-flow engines, automation এবং public website।
**DeepDOM reference:** এই report-এ “DeepDOM” বলতে DeepCharts-এর **DeepDom** product বোঝানো হয়েছে। তুলনাটি DeepCharts-এর public marketing/documentation-ভিত্তিক; paid account, broker feed বা proprietary execution independently পরীক্ষা করা হয়নি।

## Executive summary

AXEN ইতিমধ্যে একটি কার্যকর analytical foundation তৈরি করেছে: Binance Spot/USD-M market data, sequence-checked order book, trade-derived footprint/CVD, short-window liquidity heatmap, charting, paper trading, strategy signals/backtesting এবং Vantage/Exness-এর জন্য read-only MT5 connector path। Indicator engine, unified chart workspace, persisted market-depth history এবং live MT5 acceptance এখনও অসম্পূর্ণ।

সবচেয়ে গুরুত্বপূর্ণ product gap হলো data depth ও historical provenance: AXEN-এর বর্তমান Binance depth feed price-level aggregated L2; DeepDom public materials MBO/order-level resolution, icebergs, stop runs এবং replay দাবি করে। এগুলো শুধু UI feature নয়—ভিন্ন data entitlement, storage, compute ও validation প্রয়োজন। তাই parity-কে “আরও indicators যোগ করা” হিসেবে নয়, data-source capability এবং verified workflow হিসেবে পরিকল্পনা করা উচিত।

**Readiness:** market analytics ও paper workflows-এর জন্য **উল্লেখযোগ্য foundation / in progress**; validated MBO analytics, historical depth replay, live broker acceptance বা live execution-এর জন্য **এখনও ready নয়**। এই verdict code/docs audit-এর, financial বা regulatory assessment নয়।

### Status convention

- **Implemented:** source/test-এ কার্যকর ও যাচাইযোগ্য।
- **Partial:** সীমিত feed, UI path, retention, validation বা browser acceptance বাকি।
- **Not implemented / unverified:** source/doc-এ অনুপস্থিত, অথবা প্রয়োজনীয় live environment/credential দিয়ে যাচাই হয়নি।

## 1. Existing UI/UX audit

| Area | বর্তমান অবস্থা | UX মূল্যায়ন / ঝুঁকি |
|---|---|---|
| Public website | `/`-এ public landing; Platform, Features, Markets, Technology, About, Login/Register আছে। `/app` পুরনো trading UI-তে যায়। Responsive navigation ও mobile drawer আছে। | Marketing ও app-এর separation পরিষ্কার। Terminal artwork-কে illustrative বলা হয়েছে; live quote বা performance claim দেখায় না। |
| Trading workspace | Live Chart, Market, Order Flow, Advanced Charts, Automation & AI, Paper Trading, MT5 CFD views। Desktop workspace navigation এবং mobile bottom navigation আছে। | Feature breadth ভালো, কিন্তু অনেক workspace ও chart control নতুন ব্যবহারকারীর learning curve বাড়ায়। |
| Chart experience | `LiveTradingChart.tsx` এবং `AdvancedCharts.tsx`—দুটি rendering/workspace path; Lightweight Charts ও Canvas overlays/custom Canvas engine পাশাপাশি আছে। | Migration সহজ হয়েছে, তবে settings, overlays, data-status labels ও capabilities দুই chart-এ drift করতে পারে। Chart engine-কে incrementalভাবে একীভূত করা উচিত; বর্তমান renderer সরাসরি সরানো উচিত নয়। |
| Data clarity | Binance trade-derived data, estimated candle-volume profile, live-only depth এবং MT5 broker tick volume-এর semantics এক নয়। | প্রতিটি visual/metric-এ source, time range, live/stale/synced state, coverage এবং estimated/partial provenance দৃশ্যমান করা জরুরি। |
| Onboarding & account | JWT-based register/login; paper ও broker workflows-এ auth ব্যবহার হয়। MT5 connection-এর জন্য terminal/connector configuration প্রয়োজন। | Connector status, API availability এবং “connected” বনাম “registered” state-কে আলাদা করে explain করা দরকার। |
| Risk UX | Live trading default-disabled; paper mode, risk limits, kill switch ও risk disclosures আছে। | Execution mode এবং paper/live status সর্বদা prominent থাকা উচিত। Signal/AI score-কে order instruction বা calibrated probability হিসেবে দেখানো যাবে না। |
| Accessibility/responsiveness | Mobile app navigation ও public drawer আছে; browser validation-এ public site 390/768/1440 px-এ horizontal overflow ছাড়াই render হয়েছে। | Canvas-based chart interaction keyboard/screen-reader alternative, focus behavior এবং contrast-এর আলাদা accessibility pass বাকি। |

**Production observation:** public routes ও `/app` Vercel-এ 200 ফিরিয়েছে; public frontend আলাদা `axen-order-flow-api` service-এর health endpoint-এ পৌঁছেছে। এটি deployment smoke test—broker, signup, historical replay বা load acceptance নয়। [Frontend route entry](../frontend/src/main.tsx), [public site](../frontend/src/PublicSite.tsx), [existing dashboard](../frontend/src/App.tsx).

## 2. Existing Features বনাম DeepDOM Features

DeepCharts-এর public DeepDom page-এ liquidity heatmap, MBO, icebergs/tracker, stop runs, volume tools, replay/risk manager, trading terminal ও DOM trading advertise করা হয়েছে। Page-টি CVD, VWAP, Volume Profile, Volume ও DeepTrades-ও উল্লেখ করে। আলাদা DeepChart product page-এ Bid/Ask, Volume ও Delta Footprint, Volume/Delta Profile, TPO, anchored profile এবং GEX-এর কথা আছে। Vendor-এর marketing claims-কে independent performance verification হিসেবে ধরা হয়নি.

| Capability | AXEN current state | DeepDom / DeepCharts public claim | Gap / interpretation |
|---|---|---|---|
| Markets & feed | Binance Spot ও USD-M public data; Vantage/Exness MT5 connector path। | CME, Eurex, Nasdaq depth এবং supported futures datafeeds প্রচার করে। | আলাদা market/data entitlement; futures-market MBO-কে Binance price-level depth-এর সঙ্গে তুলনা করা যাবে না। MT5 availability broker/account-dependent। |
| DOM / liquidity heatmap | Sequenced Binance depth ও bounded recent history থেকে bid/ask heatmap; book imbalance ও largest-wall signals। | MBO/order-level heatmap; liquidity contrast, top contrast, bubble size/grouping এবং order-level resolution প্রচার করে। | AXEN-এর বর্তমান feed-এ individual order ID নেই; add/pull/iceberg identity বা true MBO tracker দাবি করা যাবে না। |
| Footprint / delta | Binance aggregate trades থেকে buy/sell, delta, price-level footprint, imbalance modes এবং CVD। | DeepDom page volume tools/DeepTrades; separate DeepChart page-এ footprint modes। | Core overlap আছে। AXEN-এ validated absorption/exhaustion ও বৃহত্তর historic coverage gap। আলাদা product-এর সব feature DeepDom-এর feature বলে ধরা হয়নি। |
| Volume profile | POC/VAH/VAL, HVN/LVN helpers ও live profile; feed/aggregation অনুযায়ী completeness আলাদা। | Volume Profile, dynamic POC; DeepChart-এ Volume/Delta Profile, TPO, anchored এবং swing profile advertise করা হয়। | AXEN-এ profile provenance, session boundary, truncation awareness ও profile variants standardize করতে হবে। |
| Stop/large-order analytics | Recent trade prints, walls ও কিছু heuristic footprint flags। | Stop-run tracker, big/deep trades, iceberg/reload tracking প্রচার করে। | AXEN-এ validated stop-run, MBO iceberg/reload ও configurable large-trade detector নেই। L2-only feed-এ কিছু feature সম্ভব নয়। |
| Replay & history | Candle-based SMA backtest; M12 যোগ করেছে 7-day event archive ও bounded captured-event reconstruction; complete trade coverage/UI replay নেই এবং live acceptance বাকি। | Tick/order replay, replay at selectable speed ও history workflow advertise করে। | Coverage manifests, playback UI, retention/load acceptance এবং production replay verification দরকার। |
| Trading workflow | Authenticated manual paper orders, configured risk limits; live exchange order adapter নেই এবং live trading disabled। | DOM/chart terminal, bracket/OCO, trade copier, on-chart management এবং risk workflows advertise করে। | এটি বড় scope ও safety boundary। AXEN parity বলতে আগে paper-only integration, execution simulation ও testnet validation; সরাসরি live parity নয়। |
| AI/analytics | Explainable weighted rule baseline; trained model বা calibrated confidence নয়। | Reviewed public DeepDom page মূলত flow/liquidity/trading tooling বর্ণনা করে; audited AI prediction claim পাওয়া যায়নি। | AI-কে AXEN-এর আলাদা differentiator করা সম্ভব, তবে measurable offline evaluation ছাড়া predictive/accuracy claim নয়। |

**Comparison sources (accessed 28 Nov 2026):** [DeepDom features](https://www.deepcharts.com/features/deepdom), [DeepCharts features](https://www.deepcharts.com/features/deepchart), [DeepCharts datafeeds](https://www.deepcharts.com/datafeeds), [DeepCharts homepage](https://www.deepcharts.com). Website copy ও product capabilities পরিবর্তিত হতে পারে।

## 3. Missing Indicators & Order Flow Tools

### Indicator coverage

| Category | Implemented / tested | Partial | High-priority missing |
|---|---|---|---|
| Moving averages | SMA, EMA, WMA, VWMA, RMA, HMA | Current-bar values can change | DEMA, TEMA |
| Trend / momentum | RSI, Supertrend, Bollinger Bands | Swing High/Low | MACD, Stochastic, Stoch RSI, CCI, Williams %R, ADX/+DI/-DI, Aroon, Ichimoku |
| Volatility | ATR is used internally by Supertrend | — | User-facing ATR/true range, Keltner, Donchian, historical volatility, squeeze/regime, ATR trail |
| VWAP / sessions | UTC-day VWAP | Profile/session helpers; UTC opening range | Anchored/rolling/multi-anchor VWAP, deviation bands, exchange/broker sessions, DST/session levels |
| Volume / profile | Volume bars; POC/value-area/HVN/LVN calculations | Profile variants and CVD/footprint paths | Registered relative volume, RVAT, volume oscillator/spike, profile divergence, robust multi-session/composite tooling |
| Market structure / SMC | Limited swing annotations | Some structure overlays | Confirmed BOS/CHOCH/MSS, liquidity sweep, FVG, order-block families, premium/discount and invalidation/confirmation rules |
| Order flow | Trade-side footprint, delta, CVD, VWAP, book imbalance | Diagonal/horizontal/stacked imbalance; heuristic unfinished-auction/absorption flags | Validated absorption/exhaustion, stop-run, sweep/reload, large-trade classification, configurable thresholds and robust alerts |
| Derivatives | Binance Spot/USD-M market feeds | Current CVD by market | Open Interest, funding history, liquidation clusters, long/short ratio, basis/mark premium, normalized cross-market CVD |
| MT5-specific | Normalized broker ticks/bars and source selection | Broker data persistence/connector UI | Spread/tick-volume analytics, feed latency/quality, contract metadata, broker session profiles |

`IMPLEMENTED AND TESTED` বলতে calculation ও focused tests আছে—সব chart path-এ discoverable/fully configurable এমন নয়। Live candle calculations repaint/update হতে পারে। Candle OHLC থেকে bid/ask executions বানানো যাবে না; MT5 tick volume-কে centralized exchange volume হিসেবে label করা যাবে না। Current authoritative inventory: [Milestone 11 indicator audit](MILESTONE_11_IMPLEMENTATION_PLAN.md), [indicator calculations](../frontend/src/indicators.ts), [indicator registry](../frontend/src/chart-engine/indicatorRegistry.ts), [footprint calculations](../frontend/src/footprint.ts).

### Recommended order of work

1. Registry/capability metadata, input source requirements ও repaint/provenance labels একীভূত করা।
2. User-facing ATR, MACD, ADX, Stochastic, Keltner/Donchian এবং volume indicators—calculation tests ও reference fixtures সহ।
3. Anchored VWAP, configurable sessions/timezones, alert lifecycle/anti-duplicate controls।
4. Validated order-flow detectors; heuristic vs observed state আলাদা করা।
5. Strategy/backtest integration-এ closed-bar timing, no-lookahead tests এবং unavailable-input rejection নিশ্চিত করা।
6. MBO-dependent functions-কে “not available for Binance L2” হিসেবে gate করা; unsupported metric কখনও success-shaped fallback পাবে না।

## 4. Liquidity Heatmap Upgrade

### Current baseline

- Binance Spot/USD-M depth snapshots ও updates থেকে sequence-checked local order book।
- UI-তে recent in-memory snapshots/heatmap, bid/ask intensity এবং largest-wall display; M12 পৃথক bounded 7-day raw depth/trade event archive যোগ করেছে।
- WebSocket reconnect/resynchronization path আছে; M12 shared-state mode-এ Redis lease ও snapshot coordination যোগ করেছে। Single-process/deployment acceptance এখনও আলাদা।
- M12 replay endpoint archived snapshot থেকে captured depth/trades reconstruct করে; full-window coverage, complete trade tape বা historical replay UI দাবি করে না।
- Feed price-level aggregate depth; order-level MBO নয়।

### Upgrade plan

**Phase A — Data contract & integrity**
- প্রতিটি frame-এ provider, market, symbol, exchange timestamp, receive timestamp, sequence/sync state, depth, retention window ও completeness সংরক্ষণ।
- Snapshot/diff gap, reconnect, stale feed, out-of-order frame ও symbol changes-এ UI state test।
- `LIVE / STALE / RESYNCING / PARTIAL / ARCHIVED` state স্পষ্ট করা।

**Phase B — Visual controls**
- Relative vs absolute liquidity scale, contrast/top-level contrast, bid/ask palette, price-row aggregation, intensity threshold, time decay, zoomed depth range ও wall threshold।
- Hover/selection-এ নির্দিষ্ট price level-এর displayed depth, timestamp এবং frame coverage; historical value ও current book value আলাদা করা।
- Resize/DPI, large frame count, mobile fallback এবং Canvas/WebGL benchmark acceptance।

**Phase C — Archive and replay**
- M12 bounded batch persistence, 7-day retention, indexed retrieval ও captured-event replay-এর foundation দিয়েছে; production throughput, backpressure, partitioning/compression এখনও যাচাই করতে হবে।
- Replay clock, playback speed, pause/step, visible time window এবং historical coverage marker।
- Data retention/funding/legal terms যাচাই না হওয়া পর্যন্ত historical replay বা full-depth archive প্রচার নয়।

**Phase D — Advanced analytics**
- L2-এ observed liquidity addition/removal/persistence/sweep-কে order identity নয়, price-level event হিসেবে গণনা ও label করা।
- Iceberg/MBO tracker কেবল order-level feed, stable order IDs এবং vendor terms থাকলে; otherwise explicitly unsupported।
- Detection thresholds, false-positive review ও replay fixtures ছাড়া “institutional order”, “stop hunt” বা নিশ্চিত intent দাবি নয়।

**Acceptance gates:** sequence resync property tests; stale-source warning; source/time coverage visible; persisted samples deterministically replay; memory bound/TTL tests; measured frame latency; MBO features hidden when source capability is absent।

## 5. Footprint & Volume Profile Upgrade

### Footprint

**বর্তমানে:** Binance aggregate trades থেকে aggressor-side buy/sell volume, timeframe aggregation, per-price levels, delta, POC এবং diagonal/horizontal/both imbalance; `bid-ask`, `delta`, `volume`, `pro` display modes। CVD/VWAP analytics ও recent trade prints-ও আছে।

**Gap / upgrade:**
- Candle/session/timeframe boundaries, tick-size normalization, price-row merging এবং incomplete bars-এর data coverage test করুন।
- Volume, delta, bid×ask, imbalance, stacked imbalance, per-candle POC ও large-trade overlays-কে consistent chart configuration-এ দিন।
- “Absorption”, “exhaustion”, “unfinished auction” এখনই execution fact নয়; heuristics হিসেবে threshold, evidence window এবং caveat প্রকাশ করুন।
- Historical trade coverage বর্তমানে সীমিত; backtest/replay-এ unavailable history স্পষ্টভাবে দেখান।
- MT5 footprint চালু হলে broker tick volume এবং centralized exchange trade-side volume আলাদা রাখা আবশ্যক।

### Volume Profile

**বর্তমানে:** live order-flow profile, POC এবং value-area outputs; helper calculations-এ value area, HVN/LVN, fixed-range profile ও naked POC support আছে। Profile data feed ও history অনুযায়ী partial/truncated/estimated হতে পারে।

**Gap / upgrade:**
- Session profile-কে UTC day/session boundary-তে সত্যিই reset করা, profile label এবং backend aggregation window মিলিয়ে পরীক্ষা করা।
- Live trade-derived, candle-estimated, partial, truncated, fixed-range ও archived profiles আলাদা badge/source metadata-সহ দেখানো।
- Fixed/visible/session/daily/weekly/monthly/composite/anchored workflows, developing POC/VAH/VAL এবং user-defined value-area ratio যোগ করা।
- API truncation/completeness metadata UI-তে consume করা; missing values লুকিয়ে authoritative POC/VAH/VAL হিসেবে দেখানো যাবে না।
- Tick-size/price-bin, zero-volume, sparse levels, DST/session calendar এবং repeatable reference data দিয়ে calculation tests।

**Acceptance:** একই source window থেকে chart/API/profile export একই levels দেয়; live-vs-estimated provenance দৃশ্যমান; session reset boundary tests পাস; profile truncation/coverage warning দেখা যায়; incomplete bars/depth দিয়ে backtest result তৈরি হয় না।

## 6. MT5 Vantage + Exness Data Integration

### Implemented path

- Backend-এ Vantage/Exness broker identifier, connection records, canonical instrument mapping এবং tick/bar/depth ingestion endpoints আছে।
- Windows connector agent/read-only data path broker feed-কে UTC-normalized ticks/bars হিসেবে পাঠাতে পারে; ingestion-এ separate connector token, validation ও duplicate handling আছে।
- Frontend-এ broker connection setup, CFD market watch এবং chart source selection আছে।
- Broker symbols, tick volume/real volume ও centralized exchange volume-এর semantics আলাদা রাখার ভিত্তি আছে।

### Not yet acceptance-verified

- এই audit environment-এ configured Vantage/Exness terminal, demo credentials বা Windows MT5 demo run দিয়ে live data যাচাই করা হয়নি। “Connector supported” মানে live feed already connected নয়।
- Broker server/account অনুযায়ী symbol alias, contract size, digits/tick size, trading hours, DST, market depth availability ও CFD instrument list যাচাই বাকি।
- Tick/bar staleness, sequence/duplicate behavior, restart/catch-up/backfill, connector reconnect এবং end-to-end chart freshness test বাকি।
- MT5 execution এই scope-এর বাইরে; connector read-only রাখতে হবে।

### Staged acceptance

1. Vantage ও Exness-এর আলাদা demo terminal configuration; secrets/connector credentials isolation।
2. Symbol discovery/mapping ও instrument contract metadata; no silent alias fallback।
3. Tick/bar ingestion throughput, timestamps, duplicates, stale/disconnect/reconnect এবং read-only guard tests।
4. Broker-specific UI status: registered, connected, stale, disconnected, no instrument, unsupported depth।
5. প্রতিটি broker/account-এ smoke run: instrument metadata, live tick, chart bar, source provenance, reconnect recovery।
6. Compliance/legal review এবং user consent; live execution আলাদা milestone ও independent sign-off ছাড়া নয়।

## 7. Backend ও Real-time Data Architecture

### বর্তমান flow

```text
Binance REST + Spot/USD-M WebSocket
   ├─ market ticker/candle service
   └─ sequenced depth + aggregate trade service
        ├─ order book / imbalance
        ├─ footprint / delta / CVD / VWAP / volume profile
        └─ bounded, process-local liquidity history
                 ↓ REST + WebSocket
            React chart/workspaces

MT5 Windows read-only connector
   └─ authenticated API ingestion → SQLAlchemy persistence → CFD chart/workspace
```

React/TypeScript/Vite frontend ও FastAPI async backend; SQLAlchemy async, SQLite local default এবং PostgreSQL-compatible URL support আছে। JWT auth, hashed passwords, role loading, audit events, revoked-token logic ও auth rate-limit middleware আছে। Public landing ও trading dashboard route আলাদা; production Vercel frontend এবং `axen-order-flow-api` আলাদা service।

### Architecture risks / upgrades

| Risk | Evidence / impact | Upgrade |
|---|---|---|
| Process-local live state | Order book, heatmap window, subscriptions ও কিছু limiter process memory-তে; cold start/replica-তে state ভাগ হয় না। | Shared streaming/coordination layer; Redis configured থাকলেও বর্তমান service-state backend হিসেবে ব্যবহৃত নয়। Horizontal scale test-এর আগে single-worker assumptions স্পষ্ট করুন। |
| Depth history retention | Bounded in-memory snapshots; durable depth archive/replay নেই। | Retention, partitioning, compression, backpressure, write-loss metrics ও replay schema স্থির করুন। |
| Real-time recovery | Sequence validation/resnapshot/reconnect আছে; operational metrics ও long-duration multi-client soak test বাকি। | Lag, gap, stale, reconnect, queue depth, dropped frames ও per-provider health metrics/alerts। |
| Data contracts | Binance, MT5, live/estimated profile ও chart paths-এ provenance/coverage semantics এক নয়। | Typed provider-neutral envelope: source, timestamps, sequence, quality, volume type, depth granularity, retention/coverage। |
| Two application trees | `backend/app` এবং `api/app`-এ একই ধরনের routers/services আছে। | কোন tree canonical, sync/release checks এবং one-way packaging strategy লিখিতভাবে ঠিক করুন; drift test যোগ করুন। |
| Deploy/database operations | PostgreSQL-compatible config, migrations ও Vercel services আছে; local defaults SQLite। | Production DB/migrations, backup/restore, cold-start lifespan, WebSocket duration/limits, secrets rotation এবং deployment rollback verify করুন। |
| QA gaps | Docs-এ Docker/TLS/load/backup/restore ও live broker gates open। | Repeatable staging smoke suite, soak/load, memory ceiling, migration rollback, incident runbook ও recovery rehearsal। |

API endpoints: `/api/v1/market`, `/api/v1/order-flow`, `/api/v1/auth`, `/api/v1/automation`, `/api/v1/trading`, `/api/v1/mt5`; API route inventory [routers](../backend/app/routers/). M8 verification states order flow is process-local, Redis is not shared state, and horizontal scaling/recovery are not validated: [Milestone 08 QA](MILESTONE_08_FINAL_QA.md).

## 8. AI Market Intelligence

### Current truth

- Strategy CRUD/versioning/templates এবং condition-tree evaluation আছে; live metrics-এ ticker, spread, aggressor delta, CVD, book imbalance, VWAP, POC ও liquidity wall count অন্তর্ভুক্ত।
- Signals informational/provisional/confirmed/invalidated lifecycle পায়; strategy enable করলে order submit হয় না।
- Backtest হলো closed-candle SMA workflow; costs/slippage ও কিছু risk statistics আছে, কিন্তু historical footprint/depth event archive নেই।
- AI endpoint/UI একটি explainable weighted rule baseline ব্যবহার করে। “Confidence” bounded score—calibrated probability, trained model বা prediction accuracy নয়।

### Responsible upgrade path

1. **Analytics first:** market regime (trend/range/volatility), multi-timeframe state, liquidity/order-flow confluence, data-quality/freshness এবং explainable evidence।
2. **No fabricated inputs:** source, timeframe, missing fields, stale state এবং calculation version AI response-এ ফেরত দিন; unavailable feature explicitভাবে reject/omit করুন।
3. **Evaluation:** time-split / walk-forward datasets, no-lookahead labels, benchmark baseline, calibration, precision/recall, false positive rate, regime segmentation ও drift monitoring।
4. **Human-in-the-loop:** narrative summary/condition evidence দেখান; auto-order trigger নয়। Strategy-to-paper automation-ও kill switch, risk limits, idempotency ও audit trail পাস করতে হবে।
5. **Language:** “may help organize observed data” বলা যাবে; “predicts reliably”, guaranteed returns বা uncalibrated win probability বলা যাবে না।

## 9. Complete Upgrade Roadmap — Milestone 1–12

Status existing milestone docs/source থেকে; **Proposed** মানে ভবিষ্যৎ scope, বর্তমান delivery নয়।

| # | Milestone / লক্ষ্য | Current status | Exit gate |
|---:|---|---|---|
| 1 | Product discovery, requirements, data-source capability map, UX baseline ও security boundaries | **Documentation gap:** `MILESTONE_01` file পাওয়া যায়নি; initial foundation আংশিকভাবে M2-তে নথিভুক্ত। | Owner, supported markets, data licensing, terms, acceptance tests এবং explicit non-goals অনুমোদিত। |
| 2 | Foundation: auth, roles, audit, database, security headers | **Implemented** (M2 doc)। | Auth/API test, migration and production secret/DB readiness verified। |
| 3 | Binance public market integration | **Implemented** (M3 doc)। | Spot/Futures REST/WebSocket status, retry, source timestamps ও symbol limits verified। |
| 4 | Order-flow engine: book, trades, footprint, CVD, VWAP, profile | **Implemented core** (M4 doc); history/coverage সীমিত। | Sequence-gap/reconnect, bounds, reproducible calculations, partial-history labels। |
| 5 | Advanced charts, Canvas overlays, multi-panel charting | **Implemented foundation** (M5/M9 docs); unified engine এখনও অসম্পূর্ণ। | Shared typed renderer/data contract; both old chart paths regression-safe। |
| 6 | Paper trading, risk limits, audit/idempotency | **Implemented** (M6 doc), manual paper semantics। | Risk-control tests, reconciliation, clear paper/live separation। |
| 7 | Automation, backtest ও AI analytics | **Partially implemented** (M7 doc); SMA backtest + rule baseline। | No-lookahead backtests, event history limits documented; AI benchmarked; no implicit execution। |
| 8 | QA, deployment, security & operations | **Local/source QA documented; production gates open** (M8 doc)। Frontend Vercel public deployment active। | Container/TLS, Postgres/Redis, WebSocket soak, backup/restore, monitoring, rollback drills। |
| 9 | Unified chart engine, drawings, indicators, profiles, heatmap & replay | **In progress** (M9 doc; foundation/drawings started)। | Renderer parity, preference ownership, archived-data-only replay, performance/accessibility gates। |
| 10 | Vantage/Exness MT5 read-only data integration | **Implementation present; live broker acceptance unverified** (M10 doc)। | Per-broker demo terminal tick→API→DB→chart smoke tests; stale, symbol map, UTC and read-only tests। |
| 11 | Indicator & Analytics Engine PRO | **In progress** (M11 doc; first tested slice present)। | Capability registry, calculation/fixture tests, source/repaint metadata, alerts and no-lookahead strategy integration। |
| 12 | Market Data Infrastructure & Historical Data Engine | **Implementation delivered; operational acceptance open:** 7-day Binance raw trade/depth and MT5-normalized event archive, duplicate-safe persistence, Redis Stream staging/shared snapshots in shared mode, bounded replay, and an on-demand coverage report that marks unproven completeness. | Persisted collector coverage boundaries, live Redis/PostgreSQL crash/failover and load tests, full replay evidence, and broker acceptance। |
| 13 | Unified Professional Chart Engine | **Proposed** | One typed renderer/data model; native footprint/profile/heatmap parity; multi-chart workspace and persisted preferences। |
| 14 | Deep Liquidity Engine | **Proposed** | Historical liquidity tracking, sequence-safe additions/removals, heuristics clearly labeled, and replay coverage accepted। |
| 15 | Advanced Order Flow Suite | **Proposed** | Tested cluster/imbalance/delta/large-trade/absorption detectors with source-specific evidence; no unsupported MBO/iceberg claims। |
| 16 | Advanced Volume Analytics | **Proposed** | Verified session/fixed/visible/composite profiles, developing POC/value area, and VWAP bands with provenance/timezone tests। |
| 17 | AI Market Intelligence | **Proposed** | Historical feature dataset, walk-forward/out-of-sample evaluation, calibration/drift gates, and no unvalidated predictive claims। |
| 18 | Production & Performance | **Proposed** | Docker/TLS, load/soak, backup/restore, multi-worker failover, broker acceptance, accessibility, and release sign-off। |

### Audit of existing Milestones 2–11

This review compares each milestone's own status and verification notes with targeted checks of
the current source tree. Historical test counts remain evidence from the milestone when it was
written; this is not a production penetration test, broker acceptance run, or fresh backend
regression run.

| Milestone | Audit result | Evidence and material gap |
|---|---|---|
| **M2 — Foundation** | **Core implemented; operational readiness partial.** | The milestone records authentication, role loading, audit events, security headers, and local/API verification. Revoked-token checks are present in [dependencies.py](../backend/app/dependencies.py); the auth rate limiter in [main.py](../backend/app/main.py) stores per-client request windows in middleware memory, so multi-worker coordination and long-lived client-key cleanup are not established. Container verification is also open. See [M2](MILESTONE_02_FOUNDATION.md). |
| **M3 — Binance integration** | **Public market-data slice implemented.** | The recorded REST ticker and Spot/Futures WebSocket smoke checks support the milestone claim. It is intentionally public-data-only; the document does not establish durable replay, multi-instance stream coordination, or continuing upstream availability. See [M3](MILESTONE_03_BINANCE_INTEGRATION.md). |
| **M4 — Order flow** | **Core calculations and live endpoints implemented; history is partial.** | The document records sequence-gap resync, trade deduplication, footprint, CVD, VWAP, and profile. Source has explicit 5,000-book-level, 120-footprint-bar, and 20,000-profile-level bounds in [order_flow.py](../backend/app/order_flow.py); the service is still process-local and profile truncation is possible. M9 also identifies that the Advanced Charts profile is labeled “session” without a corresponding UTC reset and that the UI does not consume truncation metadata. No archived depth replay is evidenced. See [M4](MILESTONE_04_ORDER_FLOW.md) and [M9](MILESTONE_09_IMPLEMENTATION_PLAN.md). |
| **M5 — Advanced charts** | **Useful chart/overlay foundation; not a unified chart product.** | The documented Canvas footprint, heatmap, and multi-panel layouts are present, but M9 confirms separate Live/Advanced render paths and incomplete renderer parity. Persisted split ratio/layout state is not equivalent to a general chart-preferences service. Browser verification and native profile/footprint rendering remain acceptance gaps. See [M5](MILESTONE_05_ADVANCED_CHARTS.md), [M9](MILESTONE_09_IMPLEMENTATION_PLAN.md), [LiveTradingChart.tsx](../frontend/src/LiveTradingChart.tsx), and [AdvancedCharts.tsx](../frontend/src/AdvancedCharts.tsx). |
| **M6 — Paper trading** | **Implemented within an explicitly simulated scope.** | The ledger, idempotency, audit, reconciliation, and risk controls are documented and have focused tests. Fills use the latest public ticker last price and do not simulate spread, slippage, latency, partial fills, funding, or liquidation. No private exchange order adapter is present; this is not live/testnet execution. See [M6](MILESTONE_06_TRADING.md). |
| **M7 — Automation, backtest and AI** | **Partially implemented; core limitations are clearly disclosed.** | Strategy evaluation/signals and the closed-candle SMA backtest are documented; entries occur no earlier than the next candle open. There is no strategy-to-paper execution pipeline, historical order-flow archive, walk-forward evaluation, calibration, or trained model. “Confidence” remains an uncalibrated rule score. See [M7](MILESTONE_07_AUTOMATION_AI.md), [strategy_conditions.py](../backend/app/strategy_conditions.py), and [ai_analytics.py](../backend/app/ai_analytics.py). |
| **M8 — QA and deployment** | **Local/source QA documented; production acceptance incomplete.** | The milestone records local tests, dependency checks, and security remediation, while explicitly leaving Docker/TLS, staging, load, backup/restore, Testnet, and horizontal scaling unverified. Redis is configured but does not provide shared order-flow state. Treat reported test counts as dated snapshots rather than current release evidence. See [M8](MILESTONE_08_FINAL_QA.md). |
| **M9 — Chart engine** | **In progress; core renderer and drawing foundation only.** | Phases 9.1/9.2 and part of 9.3 are documented; server-side settings, native profile/footprint parity, workspace synchronization, replay, and performance gates remain open. The plan has a verification wording mismatch: it says browser verification is pending for 9.2 while also recording a live browser inspection. Resolve that discrepancy with a repeatable acceptance result. See [M9](MILESTONE_09_IMPLEMENTATION_PLAN.md), [ChartEngine.ts](../frontend/src/chart-engine/ChartEngine.ts), and [chartEngine.test.ts](../frontend/src/chart-engine/chartEngine.test.ts). |
| **M10 — MT5 integration** | **Read-only connector implementation present; broker acceptance unverified.** | The plan records provider normalization, authenticated ingestion, persistence, and chart selection. No Vantage/Exness terminal or demo credentials were available, so live tick-to-chart freshness, symbol/contract metadata, reconnect, and broker-specific volume semantics cannot be marked passed. See [M10](MILESTONE_10_IMPLEMENTATION_PLAN.md), [mt5.py router](../backend/app/routers/mt5.py), and [MT5 service](../backend/app/mt5.py). |
| **M11 — Indicator engine** | **In progress; initial tested slice, not catalog completion.** | Registry/calculation tests and chart integration cover the first RSI, Supertrend, Bollinger Bands, and UTC Opening Range slice. Most catalog items, alerts, multi-timeframe/session support, persisted settings, and strategy/backtest integration remain open; current-bar indicators can update/repaint. See [M11](MILESTONE_11_IMPLEMENTATION_PLAN.md), [indicators.ts](../frontend/src/indicators.ts), and [indicatorRegistry.ts](../frontend/src/chart-engine/indicatorRegistry.ts). |

**Overall finding:** M2–M6 provide real foundational capabilities, but “implemented” must be read within each milestone’s stated scope. M7, M9, and M11 are explicitly incomplete; M8 has open production gates; M10 lacks external broker acceptance. The highest cross-cutting risk is not missing UI breadth but missing durable/shared market-data history and proof of recovery, freshness, and deployment behavior.

### Recommended priority sequence

1. **P0 — Trust/data integrity:** feed provenance, stale/sync/coverage state, session/profile truncation corrections, API and connector health telemetry।
2. **P1 — Core analytical parity:** indicator registry and missing core indicators; stable footprint/profile controls; L2 heatmap controls without MBO overclaims।
3. **P1 — MT5 acceptance:** Vantage + Exness Windows demo tests, canonical symbol/contract metadata, stale/reconnect coverage।
4. **P2 — History & replay:** data entitlement and retention decision first; persist candles/trades/depth only with explicit source/coverage and cost controls।
5. **P2 — Intelligence:** regime/MTF/confluence evidence, historical evaluation and confidence calibration before any predictive wording।
6. **P3 — Trading workflows:** improve paper replay and risk workflows first. Testnet/live execution remains separately scoped, disabled by default, and subject to security, compliance, and independent acceptance.

### Cross-milestone release gates

- No indicator/AI output without documented source, units, timeframe, repaint/confirmation behavior and missing-data behavior।
- No MBO/iceberg claim on price-level aggregated depth; no replay claim without archived source events।
- No broker “live” badge until recent valid tick/bar and connector health have been observed; stale/disconnected states fail visibly।
- No automated orders until centralized permission/risk gate, idempotency, kill-switch, audit, testnet and rollback acceptance pass।
- Every milestone: focused tests, full relevant regression suite, frontend/backend builds, API contract checks, desktop/tablet/mobile checks and updated operator docs।

## Source map

### Repository evidence

- [M2 Foundation](MILESTONE_02_FOUNDATION.md), [M3 Binance](MILESTONE_03_BINANCE_INTEGRATION.md), [M4 Order Flow](MILESTONE_04_ORDER_FLOW.md), [M5 Advanced Charts](MILESTONE_05_ADVANCED_CHARTS.md)
- [M6 Trading](MILESTONE_06_TRADING.md), [M7 Automation/AI](MILESTONE_07_AUTOMATION_AI.md), [M8 Final QA](MILESTONE_08_FINAL_QA.md)
- [M9 Chart Engine](MILESTONE_09_IMPLEMENTATION_PLAN.md), [M10 MT5](MILESTONE_10_IMPLEMENTATION_PLAN.md), [M11 Indicators](MILESTONE_11_IMPLEMENTATION_PLAN.md)
- [M12 Market Data Infrastructure](MILESTONE_12_MARKET_DATA_INFRASTRUCTURE.md), [M12 event archive](../backend/app/market_data_archive.py), [M12 migration](../database/migrations/versions/0005_market_data_event_archive.py)
- [Live chart](../frontend/src/LiveTradingChart.tsx), [Advanced charts](../frontend/src/AdvancedCharts.tsx), [footprint engine](../frontend/src/footprint.ts), [indicator calculations](../frontend/src/indicators.ts), [chart registry](../frontend/src/chart-engine/indicatorRegistry.ts)
- [Backend startup/API](../backend/app/main.py), [market service](../backend/app/market.py), [order-flow service](../backend/app/order_flow.py), [MT5 integration](../backend/app/routers/mt5.py), [AI analytics](../backend/app/ai_analytics.py)

### DeepCharts public references

- [DeepDom feature page](https://www.deepcharts.com/features/deepdom)
- [DeepChart feature page](https://www.deepcharts.com/features/deepchart)
- [Supported datafeeds](https://www.deepcharts.com/datafeeds)
- [DeepCharts homepage and risk disclaimer](https://www.deepcharts.com)

External feature descriptions are vendor-published and may change; they have not been independently performance-tested. This report does not imply regulatory approval, trading results, or suitability for leveraged products.
