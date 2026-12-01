import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { AdvancedChartWorkspace } from "./AdvancedCharts";
import { AutomationWorkspace } from "./Automation";
import { LiveTradingChart } from "./LiveTradingChart";
import { PaperTradingWorkspace } from "./PaperTrading";
import { CfdWorkspace } from "./CfdWorkspace";
import { getApiUrl, getWebSocketUrl } from "./api";

type Health = {
  status: string;
  environment: string;
  live_trading_enabled: boolean;
};

type Market = "spot" | "futures";
type MarketSymbols = Record<Market, string[]>;
type WorkspaceView = "market" | "order-flow" | "charts" | "automation" | "live-chart" | "paper" | "cfd";
type PaperOrderIntent = {
  market: Market;
  symbol: string;
  side: "BUY" | "SELL";
  quantity?: string;
};

type Ticker = {
  market: Market;
  symbol: string;
  last_price: string;
  bid: string;
  ask: string;
  high: string;
  low: string;
  base_volume: string;
  quote_volume: string;
  price_change: string;
  price_change_percent: string;
  trade_count: number;
};

type OrderBookLevel = [string, string];

type OrderFlow = {
  market: Market;
  symbol: string;
  book: {
    synced: boolean;
    imbalance: number;
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
  };
  analytics: {
    cvd: string;
    cumulative_volume: string;
    vwap: string;
    trade_count: number;
    footprint: Array<{
      timestamp_ms: number;
      buy?: string;
      sell?: string;
      delta: string;
      levels: Array<{ price: string; buy: string; sell: string; delta: string }>;
    }>;
    recent_trades: Array<{
      id: number;
      timestamp: string;
      timestamp_ms: number;
      price: string;
      quantity: string;
      buyer_aggressor: boolean;
      delta: string;
    }>;
    volume_profile: Array<{ price: string; volume: string; delta: string; buy?: string; sell?: string }>;
    poc: { price: string; volume: string } | null;
  };
  liquidity: {
    history: Array<{
      timestamp_ms: number;
      bids: Array<[string, string]>;
      asks: Array<[string, string]>;
    }>;
    walls: Array<{ side: string; price: string; quantity: string }>;
    synced?: boolean;
  } | null;
};

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed: ${response.status}`);
  return response.json() as Promise<T>;
}

export function formatNumber(value: string, digits = 2): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return "-";
  return number.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function App() {
  const [market, setMarket] = useState<Market>("spot");
  const [view, setView] = useState<WorkspaceView>("live-chart");
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [paperOrderIntent, setPaperOrderIntent] = useState<PaperOrderIntent | null>(null);
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [orderFlow, setOrderFlow] = useState<OrderFlow | null>(null);
  const [tickers, setTickers] = useState<Record<string, Ticker>>({});
  const [streamStatus, setStreamStatus] = useState("connecting");
  const [search, setSearch] = useState("");

  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => getJson<Health>(getApiUrl("/api/v1/health")),
    refetchInterval: 30_000,
  });

  const marketSymbols = useQuery({
    queryKey: ["market-symbols"],
    queryFn: () =>
      getJson<{ symbols_by_market: MarketSymbols }>(getApiUrl("/api/v1/market/symbols")),
  });

  const snapshot = useQuery({
    queryKey: ["market-snapshot", market],
    queryFn: () =>
      getJson<{ market: string; tickers: Ticker[] }>(
        getApiUrl(`/api/v1/market/${market}/snapshot`),
      ),
    refetchInterval: 15_000,
  });

  useEffect(() => {
    if (!snapshot.data) return;
    setTickers((current) => {
      const next = { ...current };
      snapshot.data.tickers.forEach((ticker) => {
        next[`${ticker.market}:${ticker.symbol}`] = ticker;
      });
      return next;
    });
  }, [snapshot.data]);

  useEffect(() => {
    setStreamStatus("connecting");
    const socket = new WebSocket(
      getWebSocketUrl(`/api/v1/market/${market}/stream`),
    );
    socket.onopen = () => setStreamStatus("live");
    socket.onclose = () => setStreamStatus("reconnecting");
    socket.onerror = () => setStreamStatus("error");
    socket.onmessage = (event) => {
      try {
        const ticker = JSON.parse(event.data) as Ticker;
        setTickers((current) => ({
          ...current,
          [`${ticker.market}:${ticker.symbol}`]: ticker,
        }));
      } catch {
        setStreamStatus("error");
      }
    };
    return () => socket.close();
  }, [market]);

  useEffect(() => {
    if (view !== "order-flow" && view !== "charts") return;
    setOrderFlow(null);
    let active = true;
    const refresh = async () => {
      try {
        const [book, analytics, liquidity] = await Promise.all([
          getJson<Record<string, unknown>>(getApiUrl(`/api/v1/order-flow/${market}/${symbol}/book?depth=100`)),
          getJson<Record<string, unknown>>(getApiUrl(`/api/v1/order-flow/${market}/${symbol}/analytics`)),
          getJson<Record<string, unknown>>(getApiUrl(`/api/v1/order-flow/${market}/${symbol}/liquidity`)),
        ]);
        if (!active) return;
        setOrderFlow({
          market,
          symbol,
          book: book as OrderFlow["book"],
          analytics: analytics as unknown as OrderFlow["analytics"],
          liquidity: liquidity as unknown as OrderFlow["liquidity"],
        });
      } catch {
        // Keep the last valid REST snapshot.
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [view, market, symbol]);

  const visibleTickers = useMemo(
    () =>
      Object.values(tickers)
        .filter((ticker) => ticker.market === market)
        .filter((ticker) => ticker.symbol.includes(search.toUpperCase()))
        .sort((a, b) => Number(b.quote_volume) - Number(a.quote_volume)),
    [tickers, market, search],
  );

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">AXEN <span>ORDER FLOW PRO</span></div>
        <nav className="workspace-nav" aria-label="Workspace">
          <button className={view === "live-chart" ? "active" : ""} onClick={() => setView("live-chart")} type="button">Live Chart</button>
          <button className={view === "market" ? "active" : ""} onClick={() => setView("market")} type="button">Market</button>
          <button className={view === "order-flow" ? "active" : ""} onClick={() => setView("order-flow")} type="button">Order Flow</button>
          <button className={view === "charts" ? "active" : ""} onClick={() => setView("charts")} type="button">Advanced Charts</button>
          <button className={view === "automation" ? "active" : ""} onClick={() => setView("automation")} type="button">Automation & AI</button>
          <button className={view === "paper" ? "active" : ""} onClick={() => { setPaperOrderIntent(null); setView("paper"); }} type="button">Paper Trading</button>
          <button className={view === "cfd" ? "active" : ""} onClick={() => setView("cfd")} type="button">MT5 CFD</button>
        </nav>
        <div className={health.data?.status === "ok" ? "status ok" : "status"}>
          {health.isLoading ? "Checking API" : health.error ? "API unavailable" : "API operational"}
        </div>
      </header>

      {view === "live-chart" ? (
        <LiveTradingChart
          marketTickers={Object.values(tickers)}
          onMarketChange={setMarket}
          onOpenPaperTrading={() => {
            setPaperOrderIntent(null);
            setView("paper");
          }}
          onPaperTrade={(intent) => {
            setPaperOrderIntent(intent);
            setView("paper");
          }}
        />
      ) : view === "cfd" ? (
        <CfdWorkspace />
      ) : view === "automation" ? (
        <AutomationWorkspace />
      ) : view === "charts" ? (
        <AdvancedChartWorkspace
          market={market}
          symbol={symbol}
          onMarketChange={setMarket}
          onSymbolChange={setSymbol}
          symbolsByMarket={marketSymbols.data?.symbols_by_market ?? {
            spot: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"],
            futures: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XAUUSDT"],
          }}
          orderFlow={orderFlow}
        />
      ) : view === "paper" ? (
        <PaperTradingWorkspace initialOrder={paperOrderIntent ?? undefined} />
      ) : view === "order-flow" ? (
        <>
          <section className="market-header">
            <div>
              <p className="eyebrow">REAL-TIME ORDER FLOW</p>
              <h1>{symbol}</h1>
            </div>
            <div className="market-controls">
              <input
                aria-label="Order flow symbol"
                value={symbol}
                onChange={(event) => setSymbol(event.target.value.toUpperCase())}
              />
              <div className="tabs">
                <button className={market === "spot" ? "active" : ""} onClick={() => setMarket("spot")} type="button">Spot</button>
                <button className={market === "futures" ? "active" : ""} onClick={() => setMarket("futures")} type="button">USD-M Futures</button>
              </div>
            </div>
          </section>
          {orderFlow ? (
            <section className="orderflow-grid">
              <article className="orderflow-panel">
                <h2>Order Book</h2>
                <div className="book-columns">
                  <div>
                    <h3>Bid</h3>
                    {orderFlow.book.bids.map(([price, quantity]) => (
                      <div className="book-row bid" key={`b${price}`}><span>{formatNumber(price, 4)}</span><span>{formatNumber(quantity, 6)}</span></div>
                    ))}
                  </div>
                  <div>
                    <h3>Ask</h3>
                    {orderFlow.book.asks.map(([price, quantity]) => (
                      <div className="book-row ask" key={`a${price}`}><span>{formatNumber(price, 4)}</span><span>{formatNumber(quantity, 6)}</span></div>
                    ))}
                  </div>
                </div>
                <p>Imbalance: {(orderFlow.book.imbalance * 100).toFixed(2)}%</p>
              </article>
              <article className="orderflow-panel">
                <h2>Delta / CVD</h2>
                <div className="metric-large">{formatNumber(orderFlow.analytics.cvd, 4)}</div>
                <dl>
                  <div><dt>VWAP</dt><dd>{formatNumber(orderFlow.analytics.vwap, 4)}</dd></div>
                  <div><dt>Trades</dt><dd>{orderFlow.analytics.trade_count.toLocaleString()}</dd></div>
                  <div><dt>POC</dt><dd>{orderFlow.analytics.poc ? formatNumber(orderFlow.analytics.poc.price, 4) : "-"}</dd></div>
                </dl>
              </article>
              <article className="orderflow-panel footprint-panel">
                <h2>Footprint</h2>
                {orderFlow.analytics.footprint.slice(-8).map((bar) => (
                  <div className="footprint-bar" key={bar.timestamp_ms}>
                    <span>{new Date(bar.timestamp_ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                    <b className={Number(bar.delta) >= 0 ? "positive" : "negative"}>{formatNumber(bar.delta, 2)}</b>
                  </div>
                ))}
              </article>
              <article className="orderflow-panel profile-panel">
                <h2>Volume Profile</h2>
                {orderFlow.analytics.volume_profile.slice(-30).map((level) => (
                  <div className="profile-row" key={level.price}>
                    <span>{formatNumber(level.price, 2)}</span>
                    <i style={{ width: `${Math.max(4, Math.min(100, Number(level.volume) * 8))}%` }} />
                    <b>{formatNumber(level.volume, 2)}</b>
                  </div>
                ))}
              </article>
            </section>
          ) : (
            <div className="empty-state orderflow-empty">Connecting to public Spot or Futures trade and depth streams...</div>
          )}
        </>
      ) : (
        <>
      <section className="market-header">
        <div>
          <p className="eyebrow">PUBLIC MARKET DATA</p>
          <h1>Live Market</h1>
        </div>
        <div className="market-controls">
          <input
            aria-label="Search symbol"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search symbol"
          />
          <div className="tabs">
            <button
              className={market === "spot" ? "active" : ""}
              onClick={() => setMarket("spot")}
              type="button"
            >
              Spot
            </button>
            <button
              className={market === "futures" ? "active" : ""}
              onClick={() => setMarket("futures")}
              type="button"
            >
              USD-M Futures
            </button>
          </div>
        </div>
      </section>

      <section className="market-grid" aria-label={`${market} live tickers`}>
        {visibleTickers.map((ticker) => {
          const change = Number(ticker.price_change_percent);
          return (
            <article className="ticker-card" key={`${ticker.market}:${ticker.symbol}`}>
              <div className="ticker-name">
                <strong>{ticker.symbol}</strong>
                <span>{ticker.market === "spot" ? "SPOT" : "FUTURES"}</span>
              </div>
              <div className="ticker-price">{formatNumber(ticker.last_price, 4)}</div>
              <div className={change >= 0 ? "change positive" : "change negative"}>
                {change >= 0 ? "+" : ""}{formatNumber(ticker.price_change_percent)}%
              </div>
              <dl>
                <div><dt>Bid</dt><dd>{formatNumber(ticker.bid, 4)}</dd></div>
                <div><dt>Ask</dt><dd>{formatNumber(ticker.ask, 4)}</dd></div>
                <div><dt>24h High</dt><dd>{formatNumber(ticker.high, 4)}</dd></div>
                <div><dt>24h Low</dt><dd>{formatNumber(ticker.low, 4)}</dd></div>
                <div><dt>Base Volume</dt><dd>{formatNumber(ticker.base_volume)}</dd></div>
                <div><dt>Trades</dt><dd>{ticker.trade_count.toLocaleString()}</dd></div>
              </dl>
            </article>
          );
        })}
        {visibleTickers.length === 0 && (
          <div className="empty-state">
            {snapshot.isLoading ? "Loading public Binance data..." : "No ticker data received"}
          </div>
        )}
      </section>

      <footer className="market-footer">
        <span className={`stream ${streamStatus}`}>{streamStatus}</span>
        <span>Live trading: {health.data?.live_trading_enabled ? "enabled" : "disabled"}</span>
        <span>Binance public endpoints</span>
      </footer>
        </>
      )}
      <nav className="mobile-nav" aria-label="Mobile workspace navigation">
        {([
          { view: "live-chart", label: "Chart", icon: "⌁" },
          { view: "market", label: "Market", icon: "◉" },
          { view: "order-flow", label: "Order book", icon: "⇅" },
          { view: "paper", label: "Paper", icon: "▤" },
        ] as const).map((item) => (
          <button
            aria-current={view === item.view ? "page" : undefined}
            className={view === item.view ? "active" : ""}
            key={item.view}
            onClick={() => {
              if (item.view === "paper") setPaperOrderIntent(null);
              setView(item.view);
              setMobileMoreOpen(false);
            }}
            type="button"
          >
            <span className="mobile-nav-icon" aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
          </button>
        ))}
        <button
          aria-expanded={mobileMoreOpen}
          aria-haspopup="true"
          className={mobileMoreOpen || ["charts", "automation", "cfd"].includes(view) ? "active" : ""}
          onClick={() => setMobileMoreOpen((open) => !open)}
          type="button"
        >
          <span className="mobile-nav-icon" aria-hidden="true">···</span>
          <span>More</span>
        </button>
      </nav>
      {mobileMoreOpen && (
        <nav className="mobile-more-menu" aria-label="More workspaces">
          <p>More workspaces</p>
          {([
            { view: "charts", label: "Advanced Charts" },
            { view: "automation", label: "Automation & AI" },
            { view: "cfd", label: "MT5 CFD" },
          ] as const).map((item) => (
            <button
              className={view === item.view ? "active" : ""}
              key={item.view}
              onClick={() => {
                setView(item.view);
                setMobileMoreOpen(false);
              }}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </nav>
      )}
    </main>
  );
}
