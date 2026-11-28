import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { getApiUrl } from "./api";
import { CandlestickChart } from "./chart-engine/CandlestickChart";
import {
  createDrawingHistory,
  deserializeDrawings,
  serializeDrawings,
  type DrawingObject,
  type DrawingTool,
} from "./chart-engine";

type Market = "spot" | "futures";
type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
type DepthLevel = [string, string];
type FootprintBar = {
  timestamp_ms: number;
  buy?: string;
  sell?: string;
  delta: string;
  levels: Array<{ price: string; buy: string; sell: string; delta: string }>;
};
type ProfileLevel = { price: string; volume: string; delta?: string };
type LiquiditySnapshot = {
  history: Array<{
    timestamp_ms: number;
    bids: DepthLevel[];
    asks: DepthLevel[];
  }>;
  walls: Array<{ side: string; price: string; quantity: string }>;
  synced?: boolean;
};
type OrderFlowData = {
  market: Market;
  symbol: string;
  book: {
    synced: boolean;
    imbalance: number;
    bids: DepthLevel[];
    asks: DepthLevel[];
  };
  analytics: {
    cvd: string;
    cumulative_volume?: string;
    vwap: string;
    trade_count: number;
    footprint: FootprintBar[];
    volume_profile: ProfileLevel[];
    poc: { price: string; volume: string } | null;
  };
  liquidity: LiquiditySnapshot | null;
};
type Ticker = {
  last_price: string;
  bid: string;
  ask: string;
  high: string;
  low: string;
  price_change_percent: string;
};
type MarketSymbols = Record<Market, string[]>;

const intervals = [
  ["1m", "M1"],
  ["5m", "M5"],
  ["15m", "M15"],
  ["30m", "M30"],
  ["1h", "H1"],
  ["4h", "H4"],
  ["1d", "D1"],
] as const;

const fallbackSymbols: MarketSymbols = {
  spot: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"],
  futures: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XAUUSDT"],
};

function number(value: string | number | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatNumber(value: string | number | undefined, digits = 2): string {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "--";
  return parsed.toLocaleString(undefined, { maximumFractionDigits: digits });
}

function compactNumber(value: number): string {
  return new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

function intervalMilliseconds(interval: string): number {
  const match = /^(\d+)(m|h|d)$/.exec(interval);
  if (!match) return 60_000;
  const amount = Number(match[1]);
  return amount * (match[2] === "m" ? 60_000 : match[2] === "h" ? 3_600_000 : 86_400_000);
}

function aggregateFootprint(bars: FootprintBar[], interval: string): FootprintBar[] {
  const intervalMs = intervalMilliseconds(interval);
  const grouped = new Map<number, Map<string, { buy: number; sell: number }>>();
  for (const bar of bars) {
    const time = Math.floor(bar.timestamp_ms / intervalMs) * intervalMs;
    let levels = grouped.get(time);
    if (!levels) {
      levels = new Map();
      grouped.set(time, levels);
    }
    for (const level of bar.levels) {
      const current = levels.get(level.price) ?? { buy: 0, sell: 0 };
      current.buy += number(level.buy);
      current.sell += number(level.sell);
      levels.set(level.price, current);
    }
  }
  return [...grouped.entries()]
    .sort(([first], [second]) => first - second)
    .map(([timestamp_ms, levels]) => {
      const rows = [...levels.entries()]
        .sort(([first], [second]) => Number(first) - Number(second))
        .map(([price, values]) => ({
          price,
          buy: String(values.buy),
          sell: String(values.sell),
          delta: String(values.buy - values.sell),
        }));
      return {
        timestamp_ms,
        buy: String(rows.reduce((total, row) => total + number(row.buy), 0)),
        sell: String(rows.reduce((total, row) => total + number(row.sell), 0)),
        delta: String(rows.reduce((total, row) => total + number(row.delta), 0)),
        levels: rows,
      };
    });
}

function getValueArea(levels: ProfileLevel[]) {
  const ordered = levels
    .map((level) => ({ price: number(level.price), volume: number(level.volume) }))
    .filter((level) => level.volume > 0)
    .sort((first, second) => first.price - second.price);
  if (!ordered.length) return null;

  const totalVolume = ordered.reduce((total, level) => total + level.volume, 0);
  const pocIndex = ordered.reduce(
    (best, level, index) => level.volume > ordered[best].volume ? index : best,
    0,
  );
  let lowIndex = pocIndex;
  let highIndex = pocIndex;
  let includedVolume = ordered[pocIndex].volume;
  while (includedVolume < totalVolume * 0.7 && (lowIndex > 0 || highIndex < ordered.length - 1)) {
    const lowerVolume = lowIndex > 0 ? ordered[lowIndex - 1].volume : -1;
    const upperVolume = highIndex < ordered.length - 1 ? ordered[highIndex + 1].volume : -1;
    if (upperVolume > lowerVolume) {
      highIndex += 1;
      includedVolume += ordered[highIndex].volume;
    } else {
      lowIndex -= 1;
      includedVolume += ordered[lowIndex].volume;
    }
  }
  return {
    poc: ordered[pocIndex].price,
    vah: ordered[highIndex].price,
    val: ordered[lowIndex].price,
    levels: ordered,
  };
}

function findSwingPoints(candles: Candle[]) {
  const highs: Candle[] = [];
  const lows: Candle[] = [];
  for (let index = 2; index < candles.length - 2; index += 1) {
    const candle = candles[index];
    const neighbours = candles.slice(index - 2, index + 3).filter((_, offset) => offset !== 2);
    if (neighbours.every((other) => candle.high > other.high)) highs.push(candle);
    if (neighbours.every((other) => candle.low < other.low)) lows.push(candle);
  }
  return {
    highs: highs.slice(-3).reverse(),
    lows: lows.slice(-3).reverse(),
  };
}

function renderCanvas(
  canvas: HTMLCanvasElement,
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void,
) {
  const paint = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(context, width, height);
  };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(paint);
  observer?.observe(canvas);
  paint();
  return () => observer?.disconnect();
}

function FootprintCanvas({
  bars,
  showImbalances,
}: {
  bars: FootprintBar[];
  showImbalances: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    return renderCanvas(canvas, (context, width, height) => {
      context.fillStyle = "#061326";
      context.fillRect(0, 0, width, height);
      const visible = bars.slice(-18);
      const levels = visible.flatMap((bar) => bar.levels);
      if (!levels.length) {
        context.fillStyle = "#8294aa";
        context.font = "12px sans-serif";
        context.fillText("Waiting for live trade data", 16, 26);
        return;
      }

      const prices = levels.map((level) => number(level.price));
      const minimum = Math.min(...prices);
      const maximum = Math.max(...prices);
      const range = Math.max(maximum - minimum, Math.abs(maximum) * 0.0001, 0.0001);
      const chartRight = width - 46;
      const chartBottom = height - 31;
      const chartHeight = chartBottom - 16;
      const columnWidth = (chartRight - 8) / visible.length;
      const maximumVolume = Math.max(
        ...levels.map((level) => number(level.buy) + number(level.sell)),
        1,
      );

      for (let line = 0; line <= 4; line += 1) {
        const y = 16 + (chartHeight * line) / 4;
        const price = maximum - (range * line) / 4;
        context.strokeStyle = "rgba(70, 111, 157, .2)";
        context.beginPath();
        context.moveTo(6, y);
        context.lineTo(chartRight, y);
        context.stroke();
        context.fillStyle = "#72849a";
        context.font = "8px Consolas, monospace";
        context.fillText(formatNumber(price, 2), chartRight + 5, y + 3);
      }

      visible.forEach((bar, column) => {
        const x = 7 + column * columnWidth;
        context.strokeStyle = "rgba(64, 101, 144, .17)";
        context.beginPath();
        context.moveTo(x, 12);
        context.lineTo(x, chartBottom);
        context.stroke();
        const rows = [...bar.levels]
          .sort((first, second) => number(first.price) - number(second.price))
          .slice(-16);
        const rowHeight = Math.max(4, Math.min(12, chartHeight / 20));
        rows.forEach((level) => {
          const price = number(level.price);
          const y = chartBottom - ((price - minimum) / range) * chartHeight;
          const halfWidth = Math.max(4, (columnWidth - 4) / 2);
          const buy = number(level.buy);
          const sell = number(level.sell);
          const intensity = Math.min((buy + sell) / maximumVolume, 1);
          context.fillStyle = `rgba(0, 218, 164, ${0.12 + intensity * 0.55})`;
          context.fillRect(x + 1, y - rowHeight / 2, halfWidth, rowHeight);
          context.fillStyle = `rgba(255, 75, 111, ${0.12 + intensity * 0.55})`;
          context.fillRect(x + 2 + halfWidth, y - rowHeight / 2, halfWidth, rowHeight);
          if (showImbalances && columnWidth > 35) {
            context.font = "7px Consolas, monospace";
            context.fillStyle = "#b8d5e5";
            context.fillText(compactNumber(buy), x + 2, y + 2);
            context.textAlign = "right";
            context.fillText(compactNumber(sell), x + columnWidth - 2, y + 2);
            context.textAlign = "left";
          }
        });
        const delta = number(bar.delta);
        context.fillStyle = delta >= 0 ? "#2fe0aa" : "#ff6480";
        context.font = "7px Consolas, monospace";
        context.fillText(compactNumber(delta), x + 2, height - 7);
      });

      context.fillStyle = "#75879b";
      context.font = "8px Consolas, monospace";
      context.fillText("BUY", 8, 10);
      context.fillStyle = "#ff6480";
      context.fillText("SELL", 36, 10);
    });
  }, [bars, showImbalances]);

  return <canvas ref={canvasRef} className="advanced-chart-canvas" aria-label="Live footprint chart" />;
}

function LiquidityHistoryCanvas({ liquidity }: { liquidity: LiquiditySnapshot | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    return renderCanvas(canvas, (context, width, height) => {
      context.fillStyle = "#061326";
      context.fillRect(0, 0, width, height);
      const history = liquidity?.history.slice(-80) ?? [];
      const prices = history.flatMap((snapshot) => [
        ...snapshot.bids.map(([price]) => number(price)),
        ...snapshot.asks.map(([price]) => number(price)),
      ]);
      if (!history.length || !prices.length) {
        context.fillStyle = "#8294aa";
        context.font = "11px sans-serif";
        context.fillText("Waiting for live depth history", 12, 24);
        return;
      }
      const minimum = Math.min(...prices);
      const maximum = Math.max(...prices);
      const range = Math.max(maximum - minimum, Math.abs(maximum) * 0.0001, 0.0001);
      const maxQuantity = Math.max(
        ...history.flatMap((snapshot) => [
          ...snapshot.bids.map(([, quantity]) => number(quantity)),
          ...snapshot.asks.map(([, quantity]) => number(quantity)),
        ]),
        1,
      );
      const columnWidth = width / history.length;
      const rowHeight = Math.max(height / 36, 2);
      history.forEach((snapshot, column) => {
        const x = column * columnWidth;
        for (const [priceText, quantityText] of snapshot.bids) {
          const y = height - ((number(priceText) - minimum) / range) * height;
          const intensity = Math.log1p(number(quantityText)) / Math.log1p(maxQuantity);
          context.fillStyle = `rgba(15, 195, 255, ${0.08 + intensity * 0.75})`;
          context.fillRect(x, y - rowHeight, Math.max(columnWidth + 0.5, 1), rowHeight);
        }
        for (const [priceText, quantityText] of snapshot.asks) {
          const y = height - ((number(priceText) - minimum) / range) * height;
          const intensity = Math.log1p(number(quantityText)) / Math.log1p(maxQuantity);
          context.fillStyle = `rgba(244, 62, 170, ${0.08 + intensity * 0.75})`;
          context.fillRect(x, y - rowHeight, Math.max(columnWidth + 0.5, 1), rowHeight);
        }
      });
    });
  }, [liquidity]);

  return <canvas ref={canvasRef} className="advanced-chart-canvas" aria-label="Recent live liquidity depth history" />;
}

function VolumeProfilePanel({
  levels,
  enabled,
}: {
  levels: ProfileLevel[];
  enabled: boolean;
}) {
  const area = useMemo(() => getValueArea(levels), [levels]);
  if (!enabled) {
    return <p className="advanced-empty-note">Volume profile hidden in Quick Tools.</p>;
  }
  if (!area) {
    return <p className="advanced-empty-note">Waiting for live trade volume.</p>;
  }
  const visible = area.levels
    .filter((level) => level.price >= area.val && level.price <= area.vah)
    .slice(-12);
  const maxVolume = Math.max(...visible.map((level) => level.volume), 1);
  return (
    <div className="advanced-profile-content">
      <div className="advanced-profile-levels">
        <span><i className="profile-poc" />POC <b>{formatNumber(area.poc, 2)}</b></span>
        <span><i className="profile-vah" />VAH <b>{formatNumber(area.vah, 2)}</b></span>
        <span><i className="profile-val" />VAL <b>{formatNumber(area.val, 2)}</b></span>
      </div>
      <div className="advanced-profile-rows">
        {visible.map((level) => (
          <div className={`advanced-profile-row ${level.price === area.poc ? "poc" : ""}`} key={level.price}>
            <span>{formatNumber(level.price, 2)}</span>
            <i style={{ width: `${Math.max(3, (level.volume / maxVolume) * 100)}%` }} />
            <b>{compactNumber(level.volume)}</b>
          </div>
        ))}
      </div>
      <small>Session volume · live executed trades only</small>
    </div>
  );
}

function PanelHeading({
  title,
  detail,
  badge,
}: {
  title: string;
  detail?: string;
  badge?: string;
}) {
  return (
    <div className="advanced-panel-heading">
      <div><h2>{title}</h2>{detail && <span>{detail}</span>}</div>
      {badge && <small>{badge}</small>}
    </div>
  );
}

export function AdvancedChartWorkspace({
  market,
  symbol,
  onMarketChange,
  onSymbolChange,
  symbolsByMarket,
  orderFlow,
}: {
  market: Market;
  symbol: string;
  onMarketChange: (market: Market) => void;
  onSymbolChange: (symbol: string) => void;
  symbolsByMarket: MarketSymbols;
  orderFlow: OrderFlowData | null;
}) {
  const [layout, setLayout] = useState<"2" | "3">(() =>
    localStorage.getItem("axen-chart-layout") === "3" ? "3" : "2",
  );
  const [interval, setInterval] = useState("5m");
  const [symbolDraft, setSymbolDraft] = useState(symbol);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [ticker, setTicker] = useState<Ticker | null>(null);
  const [candleState, setCandleState] = useState("loading");
  const [candleError, setCandleError] = useState("");
  const [tickerError, setTickerError] = useState("");
  const [depthEnabled, setDepthEnabled] = useState(true);
  const [volumeProfileEnabled, setVolumeProfileEnabled] = useState(true);
  const [swingsEnabled, setSwingsEnabled] = useState(true);
  const [imbalancesEnabled, setImbalancesEnabled] = useState(true);
  const [activeDrawingTool, setActiveDrawingTool] = useState<DrawingTool>("cursor");
  const drawingHistoryRef = useRef(createDrawingHistory());
  const [drawings, setDrawings] = useState<DrawingObject[]>([]);
  const drawingStorageKey = `axen-drawings:${market}:${symbol}:${interval}`;

  useEffect(() => {
    const stored = deserializeDrawings(localStorage.getItem(drawingStorageKey));
    drawingHistoryRef.current = createDrawingHistory(stored);
    setDrawings(stored);
  }, [drawingStorageKey]);

  const commitDrawings = (next: readonly DrawingObject[]) => {
    drawingHistoryRef.current.commit(next);
    const validated = next.filter((drawing) => drawing.visible);
    setDrawings(validated);
    localStorage.setItem(drawingStorageKey, serializeDrawings(validated));
  };

  const undoDrawings = () => {
    const next = drawingHistoryRef.current.undo();
    setDrawings(next);
    localStorage.setItem(drawingStorageKey, serializeDrawings(next));
  };

  const redoDrawings = () => {
    const next = drawingHistoryRef.current.redo();
    setDrawings(next);
    localStorage.setItem(drawingStorageKey, serializeDrawings(next));
  };

  useEffect(() => {
    localStorage.setItem("axen-chart-layout", layout);
  }, [layout]);

  useEffect(() => {
    setSymbolDraft(symbol);
  }, [symbol]);

  useEffect(() => {
    let active = true;
    let refreshing = false;
    const url = getApiUrl(`/api/v1/market/${market}/klines/${symbol}?interval=${interval}`);
    setCandles([]);
    setCandleError("");
    setCandleState("loading");

    const loadHistory = async () => {
      try {
        const response = await fetch(`${url}&limit=300`);
        if (!response.ok) throw new Error(`Candle request failed (${response.status})`);
        const result = await response.json() as { candles: Candle[] };
        if (!active) return;
        setCandles(result.candles);
        setCandleState("live");
      } catch (error) {
        if (!active) return;
        setCandleState("unavailable");
        setCandleError(error instanceof Error ? error.message : "Candle data unavailable");
      }
    };

    const refreshLatest = async () => {
      if (!active || refreshing) return;
      refreshing = true;
      try {
        const response = await fetch(`${url}&limit=2`);
        if (!response.ok) throw new Error(`Candle refresh failed (${response.status})`);
        const result = await response.json() as { candles: Candle[] };
        if (!active || !result.candles.length) return;
        const latest = result.candles[result.candles.length - 1];
        setCandles((current) => {
          const last = current[current.length - 1];
          if (last && latest.time < last.time) return current;
          if (last?.time === latest.time) return [...current.slice(0, -1), latest];
          return [...current, latest].slice(-300);
        });
        setCandleState("live");
        setCandleError("");
      } catch (error) {
        if (active) {
          setCandleState("stale");
          setCandleError(error instanceof Error ? error.message : "Candle refresh failed");
        }
      } finally {
        refreshing = false;
      }
    };

    void loadHistory();
    const timer = window.setInterval(() => void refreshLatest(), 3_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [interval, market, symbol]);

  useEffect(() => {
    let active = true;
    const refreshTicker = async () => {
      try {
        const response = await fetch(getApiUrl(`/api/v1/market/${market}/ticker/${symbol}`));
        if (!response.ok) throw new Error(`Ticker request failed (${response.status})`);
        const result = await response.json() as Ticker;
        if (!active) return;
        setTicker(result);
        setTickerError("");
      } catch (error) {
        if (active) {
          setTickerError(error instanceof Error ? error.message : "Ticker unavailable");
        }
      }
    };
    void refreshTicker();
    const timer = window.setInterval(() => void refreshTicker(), 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [market, symbol]);

  const currentFlow = orderFlow?.market === market && orderFlow.symbol === symbol
    ? orderFlow
    : null;
  const footprintBars = useMemo(
    () => aggregateFootprint(currentFlow?.analytics.footprint ?? [], interval),
    [currentFlow, interval],
  );
  const profileLevels = currentFlow?.analytics.volume_profile ?? [];
  const area = useMemo(() => getValueArea(profileLevels), [profileLevels]);
  const swings = useMemo(() => findSwingPoints(candles), [candles]);
  const swingMarkers = useMemo(() => ({
    highs: swingsEnabled ? swings.highs.map((candle) => candle.time) : [],
    lows: swingsEnabled ? swings.lows.map((candle) => candle.time) : [],
  }), [swings, swingsEnabled]);
  const currentCandle = candles[candles.length - 1];
  const price = number(ticker?.last_price) || currentCandle?.close || 0;
  const bestBid = number(ticker?.bid) || number(currentFlow?.book.bids[0]?.[0]);
  const bestAsk = number(ticker?.ask) || number(currentFlow?.book.asks[0]?.[0]);
  const spread = bestBid > 0 && bestAsk > 0 ? bestAsk - bestBid : 0;
  const dayRange = ticker && price > 0
    ? ((number(ticker.high) - number(ticker.low)) / price) * 100
    : 0;
  const marketList = symbolsByMarket[market]?.length
    ? symbolsByMarket[market]
    : fallbackSymbols[market];
  const statusText = candleError || tickerError
    ? "DATA STALE"
    : candleState === "live"
      ? "LIVE DATA"
      : candleState.toUpperCase();

  const handleMarketChange = (nextMarket: Market) => {
    onMarketChange(nextMarket);
    const available = symbolsByMarket[nextMarket]?.length
      ? symbolsByMarket[nextMarket]
      : fallbackSymbols[nextMarket];
    if (!available.includes(symbol)) onSymbolChange(available[0] ?? "BTCUSDT");
  };

  const submitSymbol = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextSymbol = symbolDraft.trim().toUpperCase();
    if (nextSymbol) onSymbolChange(nextSymbol);
  };

  const flowVolume = useMemo(() => {
    const bars = currentFlow?.analytics.footprint.slice(-20) ?? [];
    return bars.reduce((totals, bar) => {
      const levels = bar.levels ?? [];
      totals.buy += number(bar.buy) || levels.reduce((sum, level) => sum + number(level.buy), 0);
      totals.sell += number(bar.sell) || levels.reduce((sum, level) => sum + number(level.sell), 0);
      return totals;
    }, { buy: 0, sell: 0 });
  }, [currentFlow]);
  const totalFlowVolume = flowVolume.buy + flowVolume.sell;
  const buyPercent = totalFlowVolume ? (flowVolume.buy / totalFlowVolume) * 100 : 0;
  const sellPercent = totalFlowVolume ? 100 - buyPercent : 0;
  const keyLevels = [
    { label: "24h High", value: ticker ? formatNumber(ticker.high, 2) : "--", tone: "sell" },
    { label: "24h Low", value: ticker ? formatNumber(ticker.low, 2) : "--", tone: "buy" },
    { label: "Session POC", value: area ? formatNumber(area.poc, 2) : "--", tone: "poc" },
    {
      label: "Largest bid wall",
      value: currentFlow?.liquidity?.walls.find((wall) => wall.side === "bid")
        ? formatNumber(currentFlow.liquidity.walls.find((wall) => wall.side === "bid")?.price, 2)
        : "--",
      tone: "buy",
    },
    {
      label: "Largest ask wall",
      value: currentFlow?.liquidity?.walls.find((wall) => wall.side === "ask")
        ? formatNumber(currentFlow.liquidity.walls.find((wall) => wall.side === "ask")?.price, 2)
        : "--",
      tone: "sell",
    },
  ];

  return (
    <section className="advanced-workspace">
      <header className="advanced-heading">
        <div>
          <p className="eyebrow">REAL-TIME MARKET WORKSPACE</p>
          <h1>Advanced Order Flow</h1>
        </div>
        <div className="advanced-market-status">
          <i className={candleState === "live" ? "status-dot live" : "status-dot"} />
          <span>{statusText}</span>
          <b>{market === "spot" ? "BINANCE SPOT" : "BINANCE USD-M"}</b>
        </div>
      </header>

      <div className="advanced-toolbar">
        <div className="advanced-market-selectors">
          <label className="advanced-select-label">
            <span>MARKET</span>
            <select
              aria-label="Advanced chart market"
              value={market}
              onChange={(event) => handleMarketChange(event.target.value as Market)}
            >
              <option value="spot">Spot</option>
              <option value="futures">USD-M Futures</option>
            </select>
          </label>
          <label className="advanced-select-label symbol-select">
            <span>SYMBOL</span>
            <select
              aria-label="Advanced chart symbol"
              value={marketList.includes(symbol) ? symbol : ""}
              onChange={(event) => {
                setSymbolDraft(event.target.value);
                onSymbolChange(event.target.value);
              }}
            >
              {!marketList.includes(symbol) && <option value="">Select a symbol</option>}
              {marketList.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <form className="advanced-symbol-form" onSubmit={submitSymbol}>
            <input
              aria-label="Enter another symbol"
              value={symbolDraft}
              onChange={(event) => setSymbolDraft(event.target.value)}
              placeholder="Symbol"
            />
            <button type="submit">LOAD</button>
          </form>
        </div>

        <div className="advanced-intervals" role="group" aria-label="Advanced chart timeframe">
          {intervals.map(([value, label]) => (
            <button
              className={interval === value ? "active" : ""}
              key={value}
              onClick={() => setInterval(value)}
              type="button"
            >
              {label}
            </button>
          ))}
        </div>

        <div className="advanced-stats">
          <div><span>LAST PRICE</span><strong>{price ? formatNumber(price, 4) : "--"}</strong></div>
          <div><span>SPREAD</span><strong>{spread ? formatNumber(spread, 4) : "--"}</strong></div>
          <div><span>24H RANGE</span><strong>{dayRange ? `${formatNumber(dayRange, 2)}%` : "--"}</strong></div>
        </div>

        <div className="advanced-layout-controls" aria-label="Chart panel layout">
          <button className={layout === "2" ? "active" : ""} onClick={() => setLayout("2")} type="button">2 Panels</button>
          <button className={layout === "3" ? "active" : ""} onClick={() => setLayout("3")} type="button">3 Panels</button>
        </div>
        <div className="advanced-layout-controls" aria-label="Native chart drawing tools">
          {([
            ["cursor", "Cursor"],
            ["trend_line", "Trend"],
            ["horizontal_line", "H-Line"],
            ["ray", "Ray"],
            ["rectangle", "Range"],
            ["text", "Text"],
          ] as Array<[DrawingTool, string]>).map(([tool, label]) => (
            <button
              className={activeDrawingTool === tool ? "active" : ""}
              onClick={() => setActiveDrawingTool(tool)}
              type="button"
              key={tool}
            >
              {label}
            </button>
          ))}
          <button onClick={undoDrawings} type="button" title="Undo drawing">Undo</button>
          <button onClick={redoDrawings} type="button" title="Redo drawing">Redo</button>
        </div>
      </div>

      {(candleError || tickerError) && (
        <div className="advanced-data-warning" role="status">
          {candleError || tickerError}. Showing only data currently available from Binance.
        </div>
      )}

      <div className={`advanced-primary-grid panels-${layout}`}>
        <article className="advanced-panel advanced-main-panel">
          <PanelHeading
            title="Footprint Chart"
            detail={`${symbol} · ${interval} · buy / sell volume at price`}
            badge={footprintBars.length ? "LIVE TRADES" : "WAITING"}
          />
          <FootprintCanvas bars={footprintBars} showImbalances={imbalancesEnabled} />
          <div className="advanced-chart-legend">
            <span><i className="legend-buy" />Buy volume</span>
            <span><i className="legend-sell" />Sell volume</span>
            <b>Delta {formatNumber(currentFlow?.analytics.footprint.at(-1)?.delta, 2)}</b>
          </div>
        </article>
        <article className="advanced-panel advanced-main-panel">
          <PanelHeading
            title={layout === "2" ? "Liquidity Heatmap + Candles" : "Candlestick Chart"}
            detail={`${symbol} · ${interval} · current depth levels at right`}
            badge={currentFlow?.book.synced ? "DEPTH SYNCED" : "DEPTH WAITING"}
          />
          <CandlestickChart
            bars={candles}
            bids={currentFlow?.book.bids.slice(0, 32)}
            asks={currentFlow?.book.asks.slice(0, 32)}
            depthEnabled={layout === "2" && depthEnabled}
            depthSynced={currentFlow?.book.synced ?? false}
            swings={swingMarkers}
            interval={interval}
            activeDrawingTool={activeDrawingTool}
            drawings={drawings}
            onDrawingsChange={commitDrawings}
          />
          <div className="advanced-chart-legend">
            <span><i className="legend-candle-up" />Up candle</span>
            <span><i className="legend-candle-down" />Down candle</span>
            <span><i className="legend-depth" />Live depth bands</span>
            <b>{candles.length.toLocaleString()} candles loaded</b>
          </div>
        </article>
        {layout === "3" && (
          <article className="advanced-panel advanced-main-panel">
            <PanelHeading
              title="Recent Liquidity History"
              detail="Live depth snapshots · not historical archive"
              badge={currentFlow?.liquidity?.history.length ? "LIVE DEPTH" : "WAITING"}
            />
            <LiquidityHistoryCanvas liquidity={currentFlow?.liquidity ?? null} />
            <div className="advanced-chart-legend">
              <span><i className="legend-buy" />Bid liquidity</span>
              <span><i className="legend-sell" />Ask liquidity</span>
              <b>{currentFlow?.liquidity?.history.length ?? 0} snapshots</b>
            </div>
          </article>
        )}
      </div>

      <div className="advanced-bottom-grid">
        <article className="advanced-panel advanced-bottom-panel">
          <PanelHeading title="Volume Profile" detail="Session · live executed trades" badge="VOLUME" />
          <VolumeProfilePanel levels={profileLevels} enabled={volumeProfileEnabled} />
        </article>

        <article className="advanced-panel advanced-bottom-panel">
          <PanelHeading title="Order Flow Analytics" detail="Recent aggressor activity" />
          <div className="advanced-flow-analytics">
            <div className="flow-volume-rings">
              <div className="flow-ring" style={{ background: `conic-gradient(#18d9b0 ${buyPercent}%, #152b42 0)` }}>
                <span>{formatNumber(buyPercent, 1)}%</span>
              </div>
              <div className="flow-ring sell-ring" style={{ background: `conic-gradient(#ff5079 ${sellPercent}%, #152b42 0)` }}>
                <span>{formatNumber(sellPercent, 1)}%</span>
              </div>
              <div><small>BUY VOLUME</small><strong>{compactNumber(flowVolume.buy)}</strong></div>
              <div><small>SELL VOLUME</small><strong>{compactNumber(flowVolume.sell)}</strong></div>
            </div>
            <div className="flow-metric-grid">
              <div><span>Delta</span><b className={flowVolume.buy >= flowVolume.sell ? "text-buy" : "text-sell"}>{compactNumber(flowVolume.buy - flowVolume.sell)}</b></div>
              <div><span>Cumulative Delta</span><b>{formatNumber(currentFlow?.analytics.cvd, 2)}</b></div>
              <div><span>Order Book Imbalance</span><b>{currentFlow?.book.synced ? `${formatNumber(currentFlow.book.imbalance * 100, 1)}%` : "--"}</b></div>
              <div><span>Trade Count</span><b>{currentFlow?.analytics.trade_count.toLocaleString() ?? "--"}</b></div>
            </div>
          </div>
        </article>

        <article className="advanced-panel advanced-bottom-panel">
          <PanelHeading title="Swing Points" detail="Derived from selected candle interval" />
          <CandlestickChart
            bars={candles.slice(-80)}
            swings={swingMarkers}
            interval={interval}
            compact
          />
          <div className="swing-summary">
            <span className="text-sell">▲ High {swings.highs[0] ? formatNumber(swings.highs[0].high, 2) : "--"}</span>
            <span className="text-buy">▼ Low {swings.lows[0] ? formatNumber(swings.lows[0].low, 2) : "--"}</span>
          </div>
        </article>

        <article className="advanced-panel advanced-bottom-panel">
          <PanelHeading title="Key Levels" detail="Binance market and current depth" />
          <div className="advanced-key-levels">
            {keyLevels.map((level) => (
              <div className={`key-level ${level.tone}`} key={level.label}>
                <span>{level.label}</span><b>{level.value}</b>
              </div>
            ))}
          </div>
        </article>

        <article className="advanced-panel advanced-bottom-panel quick-tools-panel">
          <PanelHeading title="Quick Tools" detail="Chart overlays" />
          <div className="advanced-quick-tools">
            <label><input type="checkbox" checked={depthEnabled} onChange={(event) => setDepthEnabled(event.target.checked)} /> Live depth zones</label>
            <label><input type="checkbox" checked={volumeProfileEnabled} onChange={(event) => setVolumeProfileEnabled(event.target.checked)} /> Volume profile</label>
            <label><input type="checkbox" checked={swingsEnabled} onChange={(event) => setSwingsEnabled(event.target.checked)} /> Swing points</label>
            <label><input type="checkbox" checked={imbalancesEnabled} onChange={(event) => setImbalancesEnabled(event.target.checked)} /> Footprint values</label>
            <button
              onClick={() => {
                setDepthEnabled(true);
                setVolumeProfileEnabled(true);
                setSwingsEnabled(true);
                setImbalancesEnabled(true);
              }}
              type="button"
            >
              Reset overlays
            </button>
          </div>
        </article>
      </div>

      <footer className="advanced-footer">
        <strong>{symbol}</strong><span>{interval.toUpperCase()} timeframe</span>
        <i className={candleState === "live" ? "status-dot live" : "status-dot"} />
        <span>{statusText}</span>
        <span>{currentFlow?.book.synced ? "Order book synced" : "Order book syncing"}</span>
        <span className="advanced-footer-right">Public Binance data · execution off</span>
      </footer>
    </section>
  );
}
