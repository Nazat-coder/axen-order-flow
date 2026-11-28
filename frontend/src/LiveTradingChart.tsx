import { useEffect, useMemo, useRef, useState } from "react";
import {
  ColorType,
  createChart,
  CrosshairMode,
  type UTCTimestamp,
} from "lightweight-charts";
import { getApiUrl, getWebSocketUrl } from "./api";
import {
  aggregateFootprintBars,
  analyzeFootprintBarSignals,
  analyzeFootprintRows,
  calculateDeltaPercentage,
  type FootprintBar,
  type FootprintDisplayMode,
  type FootprintImbalanceMode,
} from "./footprint";
import {
  calculateVolumeProfileLevels,
  calculateBollingerBands,
  calculateFixedRangeVolumeProfile,
  calculateMovingAverage,
  calculateOpeningRange,
  calculateRSI,
  calculateSupertrend,
  calculateVWAP,
  findNakedPocLevels,
  getUtcPeriodBounds,
  selectVolumeProfileWindow,
  type FixedRangeProfile,
  type IndicatorCandle,
  type MovingAverageType,
  type TimedPoc,
  type VolumeProfileLevel,
  type VolumeProfileLevels,
} from "./indicators";
import {
  aggregateTradeCandles,
  mergeTradeHistory,
  volumeBubbleRadius,
  type TradePrint,
} from "./trades";
import type { IndicatorId } from "./chart-engine/indicatorRegistry";

type Market = "spot" | "futures";
type FixedRange = { start: number; end: number | null };
type ProfileTimeRange = { start: number; end: number };
type VolumeProfileIndicator =
  | "vrvp"
  | "session"
  | "daily"
  | "weekly"
  | "monthly"
  | "composite"
  | "anchored";
type VolumeProfileViewId = VolumeProfileIndicator | "frvp";
type ProfileLevelSelection = {
  poc: boolean;
  vah: boolean;
  val: boolean;
  hvn: boolean;
  lvn: boolean;
  developingPoc: boolean;
  nakedPoc: boolean;
};
type VolumeProfileView = {
  id: VolumeProfileViewId;
  label: string;
  color: string;
  profile: FixedRangeProfile;
  levels: VolumeProfileLevels | null;
  partial: boolean;
};
type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quote_volume?: string;
  trade_count?: number;
  closed?: boolean;
};
type DepthSide = Array<[string, string]>;
type HeatmapFrame = { timestamp_ms: number; bids: DepthSide; asks: DepthSide };
type Trade = TradePrint;
type FlowMessage = {
  symbol: string;
  market: Market;
  book: { synced: boolean; bids: DepthSide; asks: DepthSide; imbalance: number };
  analytics: {
    cvd: string;
    vwap: string;
    footprint: Array<{
      timestamp_ms: number;
      buy: string;
      sell: string;
      delta: string;
      levels: Array<{ price: string; buy: string; sell: string; delta: string }>;
    }>;
    volume_profile: Array<{ price: string; buy: string; sell: string; volume: string; delta: string }>;
    recent_trades: Trade[];
  };
  liquidity: { history: HeatmapFrame[]; walls: Array<{ side: string; price: string; quantity: string }> };
};
type PaperOrderIntent = { market: Market; symbol: string; side: "BUY" | "SELL" };

const intervals = ["1s", "5s", "15s", "30s", "1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"];
const profileIndicatorOptions: Array<[VolumeProfileIndicator, string, string]> = [
  ["vrvp", "Visible Range", "Profile for candles currently in view"],
  ["session", "Session", "Current UTC session, midnight to now"],
  ["daily", "Daily", "Previous completed UTC day"],
  ["weekly", "Weekly", "Current UTC week"],
  ["monthly", "Monthly", "Current UTC month"],
  ["composite", "Composite", "All loaded chart history"],
  ["anchored", "Anchored", "Choose a candle to anchor the profile"],
];
const volumeProfileColors: Record<VolumeProfileViewId, string> = {
  vrvp: "#56b4e9",
  session: "#27c98b",
  daily: "#f5c451",
  weekly: "#d88bff",
  monthly: "#ff9768",
  composite: "#f06678",
  anchored: "#68a7ff",
  frvp: "#d9c7a0",
};
const profileLevelOptions: Array<[keyof ProfileLevelSelection, string, string]> = [
  ["poc", "POC", "Point of Control"],
  ["vah", "VAH", "Value Area High (70%)"],
  ["val", "VAL", "Value Area Low (70%)"],
  ["hvn", "HVN", "High Volume Nodes"],
  ["lvn", "LVN", "Low Volume Nodes"],
  ["developingPoc", "Developing POC", "Current UTC session POC"],
  ["nakedPoc", "Naked POC", "Untested completed daily POCs"],
];
const movingAverageTypes: MovingAverageType[] = ["SMA", "EMA", "WMA", "VWMA", "RMA", "HMA"];
const indicatorColors: Record<"VWAP" | "SUPERTREND" | "BB" | MovingAverageType, string> = {
  VWAP: "#f5c451",
  SUPERTREND: "#27c98b",
  BB: "#68a7ff",
  SMA: "#68a7ff",
  EMA: "#d88bff",
  WMA: "#ff9768",
  VWMA: "#54d3d0",
  RMA: "#ff6f91",
  HMA: "#a7e36d",
};
const defaultPeriods: Record<MovingAverageType, number> = {
  SMA: 20,
  EMA: 20,
  WMA: 20,
  VWMA: 20,
  RMA: 14,
  HMA: 20,
};
type ConfigurableIndicator = MovingAverageType | "RSI" | "SUPERTREND" | "BB";
type SelectableIndicator = IndicatorId;

function number(value: string | number, digits = 2): string {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? parsed.toLocaleString(undefined, { maximumFractionDigits: digits })
    : "-";
}

function profilePriceDigits(price: number): number {
  if (!Number.isFinite(price) || price === 0) return 4;
  return Math.max(0, Math.min(10, 4 - Math.floor(Math.log10(Math.abs(price)))));
}

function compactVolume(value: number): string {
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value);
  if (absolute >= 1000) return `${sign}${(absolute / 1000).toFixed(1)}k`;
  if (absolute >= 10) return `${sign}${absolute.toFixed(1)}`;
  if (absolute >= 1) return `${sign}${absolute.toFixed(2)}`;
  return `${sign}${absolute.toFixed(3)}`;
}

function chartIntervalSeconds(interval: string): number {
  const amount = Number.parseInt(interval, 10);
  const unit = interval.slice(-1);
  const unitSeconds = unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : 86_400;
  return amount * unitSeconds;
}

function FootprintOverlay({
  container,
  chart,
  series,
  candles,
  bars,
  enabled,
  mode,
  showPoc,
  showImbalance,
  showAbsorption,
  showExhaustion,
  showUnfinishedAuction,
  imbalanceRatio,
  imbalanceMode,
  minImbalanceVolume,
  minStackedLevels,
}: {
  container: HTMLDivElement | null;
  chart: ReturnType<typeof createChart> | null;
  series: ReturnType<ReturnType<typeof createChart>["addCandlestickSeries"]> | null;
  candles: Candle[];
  bars: FootprintBar[];
  enabled: boolean;
  mode: FootprintDisplayMode;
  showPoc: boolean;
  showImbalance: boolean;
  showAbsorption: boolean;
  showExhaustion: boolean;
  showUnfinishedAuction: boolean;
  imbalanceRatio: number;
  imbalanceMode: FootprintImbalanceMode;
  minImbalanceVolume: number;
  minStackedLevels: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !container || !chart || !series || !enabled) return;

    const paint = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = container.clientWidth;
      const height = container.clientHeight;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = "rgba(8, 11, 16, 0.62)";
      context.fillRect(0, 0, width, height);

      const logicalRange = chart.timeScale().getVisibleLogicalRange();
      const visibleStart = logicalRange
        ? Math.max(0, Math.floor(logicalRange.from) - 1)
        : Math.max(0, candles.length - 30);
      const visibleEnd = logicalRange
        ? Math.min(candles.length, Math.ceil(logicalRange.to) + 2)
        : candles.length;
      const visibleCandles = candles.slice(visibleStart, visibleEnd);
      if (!visibleCandles.length) return;
      const minPrice = Math.min(...visibleCandles.map((candle) => candle.low));
      const maxPrice = Math.max(...visibleCandles.map((candle) => candle.high));
      const priceRange = Math.max(maxPrice - minPrice, 1);
      const plotHeight = Math.max(height - 34, 1);
      const rowCount = Math.max(12, Math.min(30, Math.floor((plotHeight * 0.68) / 14)));
      const priceStep = priceRange / rowCount;
      const maxVolume = Math.max(
        ...bars.flatMap((bar) => bar.levels.map((level) => level.buy + level.sell)),
        1,
      );
      const barsByTime = new Map(bars.map((bar) => [bar.time, bar]));
      const candlesByTime = visibleCandles.map((candle, index) => ({
        candle,
        index,
        x: chart.timeScale().timeToCoordinate(candle.time as UTCTimestamp),
      })).filter((item): item is typeof item & { x: number } => item.x !== null);

      if (!candlesByTime.length) {
        context.fillStyle = "#8c98a9";
        context.font = "11px sans-serif";
        context.fillText("Waiting for footprint trades", 14, 22);
        return;
      }

      candlesByTime.forEach(({ candle, index, x }) => {
        const nextX = candlesByTime[index + 1]?.x;
        const previousX = candlesByTime[index - 1]?.x;
        const columnWidth = Math.max(
          18,
          Math.min(56, Math.abs((nextX ?? x + (x - (previousX ?? x - 24))) - x) * 0.82),
        );
        const left = x - columnWidth / 2;
        const footprint = barsByTime.get(candle.time);
        if (!footprint) return;
        const signals = analyzeFootprintBarSignals(
          footprint,
          candle,
          minImbalanceVolume,
          imbalanceRatio,
        );

        const rows = new Map<number, { buy: number; sell: number }>();
        footprint.levels.forEach((level) => {
          const row = Math.max(
            0,
            Math.min(rowCount - 1, Math.floor(((level.price - minPrice) / priceRange) * rowCount)),
          );
          const totals = rows.get(row) ?? { buy: 0, sell: 0 };
          totals.buy += level.buy;
          totals.sell += level.sell;
          rows.set(row, totals);
        });

        const analyzedRows = analyzeFootprintRows(
          Array.from({ length: rowCount }, (_, row) => ({
            row,
            buy: rows.get(row)?.buy ?? 0,
            sell: rows.get(row)?.sell ?? 0,
          })),
          imbalanceRatio,
          minImbalanceVolume,
          minStackedLevels,
          imbalanceMode,
        );
        const maxDelta = Math.max(
          ...analyzedRows.map((row) => Math.abs(row.buy - row.sell)),
          1,
        );

        analyzedRows.forEach(({ row, buy, sell, poc, imbalance, stacked }) => {
          const volume = buy + sell;
          if (volume === 0) return;
          const price = minPrice + ((row + 0.5) / rowCount) * priceRange;
          const y = series.priceToCoordinate(price);
          if (y === null || y < 0 || y > plotHeight) return;
          const nextPrice = price + priceStep;
          const nextY = series.priceToCoordinate(nextPrice);
          const cellHeight = Math.max(8, Math.min(16, Math.abs((nextY ?? y - 10) - y) - 1));
          const halfWidth = Math.max(8, (columnWidth - 3) / 2);
          const volumeIntensity = Math.sqrt(volume / maxVolume);
          const alpha = 0.2 + volumeIntensity * 0.58;
          const delta = buy - sell;
          context.fillStyle = "#f0f3f7";
          context.font = `${Math.max(6, Math.min(8, columnWidth / 7))}px Consolas, monospace`;
          context.textAlign = "center";
          context.textBaseline = "middle";
          if (mode === "delta") {
            const deltaAlpha = 0.22 + Math.sqrt(Math.abs(delta) / maxDelta) * 0.62;
            context.fillStyle =
              delta >= 0
                ? `rgba(29, 160, 111, ${deltaAlpha})`
                : `rgba(211, 69, 88, ${deltaAlpha})`;
            context.fillRect(left, y - cellHeight / 2, columnWidth, cellHeight);
            context.fillStyle = "#f0f3f7";
            context.fillText(`${delta > 0 ? "+" : ""}${compactVolume(delta)}`, x, y, columnWidth - 2);
          } else if (mode === "volume") {
            context.fillStyle = `rgba(91, 145, 211, ${alpha})`;
            context.fillRect(left, y - cellHeight / 2, columnWidth, cellHeight);
            context.fillStyle = "#f0f3f7";
            context.fillText(compactVolume(volume), x, y, columnWidth - 2);
          } else {
            context.fillStyle = `rgba(211, 69, 88, ${alpha})`;
            context.fillRect(left, y - cellHeight / 2, halfWidth, cellHeight);
            context.fillStyle = `rgba(29, 160, 111, ${alpha})`;
            context.fillRect(left + halfWidth + 2, y - cellHeight / 2, halfWidth, cellHeight);
            context.strokeStyle = "rgba(8, 11, 16, 0.85)";
            context.lineWidth = 1;
            context.strokeRect(left, y - cellHeight / 2, halfWidth, cellHeight);
            context.strokeRect(left + halfWidth + 2, y - cellHeight / 2, halfWidth, cellHeight);
            context.fillStyle = "#f0f3f7";
            context.fillText(compactVolume(sell), left + halfWidth / 2, y, halfWidth - 1);
            context.fillText(compactVolume(buy), left + halfWidth + 2 + halfWidth / 2, y, halfWidth - 1);
          }

          if (showPoc && poc) {
            context.strokeStyle = "#f5c451";
            context.lineWidth = 1.5;
            context.strokeRect(left, y - cellHeight / 2, columnWidth, cellHeight);
          }

          if (mode === "pro" && showImbalance && imbalance) {
            const highlightWidth = mode === "pro" ? halfWidth : columnWidth;
            const highlightX =
              mode === "pro" && imbalance === "buy" ? left + halfWidth + 2 : left;
            context.strokeStyle =
              imbalance === "buy" ? "#82e6bc" : "#ff9ba7";
            context.lineWidth = stacked ? 2 : 1.5;
            context.strokeRect(
              highlightX,
              y - cellHeight / 2,
              highlightWidth,
              cellHeight,
            );
            if (stacked) {
              context.fillStyle = imbalance === "buy" ? "#82e6bc" : "#ff9ba7";
              context.font = "7px Consolas, monospace";
              context.textAlign = "right";
              context.fillText("×", left + columnWidth - 1, y - cellHeight / 2 + 3);
              context.textAlign = "center";
            }
          }
        });

        let highOffset = -8;
        let lowOffset = 8;
        const drawSignal = (label: string, color: string, price: number, offset: number) => {
          const priceY = series.priceToCoordinate(price as Parameters<typeof series.priceToCoordinate>[0]);
          const y = Math.max(9, Math.min(plotHeight - 8, (priceY ?? plotHeight / 2) + offset));
          context.font = "bold 7px Consolas, monospace";
          const badgeWidth = context.measureText(label).width + 8;
          const badgeX = Math.max(2, Math.min(width - badgeWidth - 2, x - badgeWidth / 2));
          context.fillStyle = "rgba(8, 11, 16, 0.94)";
          context.fillRect(badgeX, y - 6, badgeWidth, 12);
          context.strokeStyle = color;
          context.lineWidth = 1;
          context.strokeRect(badgeX, y - 6, badgeWidth, 12);
          context.fillStyle = color;
          context.textAlign = "center";
          context.textBaseline = "middle";
          context.fillText(label, badgeX + badgeWidth / 2, y);
        };
        if (showAbsorption && signals.absorption) {
          const atHigh = signals.absorption === "buy";
          drawSignal(
            signals.absorption === "buy" ? "ABS BUY" : "ABS SELL",
            signals.absorption === "buy" ? "#8de1ff" : "#ffbc80",
            atHigh ? candle.high : candle.low,
            atHigh ? highOffset : lowOffset,
          );
          if (atHigh) highOffset -= 12;
          else lowOffset += 12;
        }
        if (showExhaustion && signals.buyersExhausted) {
          drawSignal("EXH BUY", "#f5c451", candle.high, highOffset);
          highOffset -= 12;
        }
        if (showExhaustion && signals.sellersExhausted) {
          drawSignal("EXH SELL", "#f5c451", candle.low, lowOffset);
          lowOffset += 12;
        }
        if (showUnfinishedAuction && signals.unfinishedHigh) {
          drawSignal("UA HIGH", "#d9a8ff", candle.high, highOffset);
          highOffset -= 12;
        }
        if (showUnfinishedAuction && signals.unfinishedLow) {
          drawSignal("UA LOW", "#d9a8ff", candle.low, lowOffset);
          lowOffset += 12;
        }
      });
    };

    paint();
    const resizeObserver = new ResizeObserver(paint);
    resizeObserver.observe(container);
    chart.timeScale().subscribeVisibleTimeRangeChange(paint);
    return () => {
      resizeObserver.disconnect();
      chart.timeScale().unsubscribeVisibleTimeRangeChange(paint);
    };
  }, [
    container,
    chart,
    series,
    candles,
    bars,
    enabled,
    mode,
    showPoc,
    showImbalance,
    showAbsorption,
    showExhaustion,
    showUnfinishedAuction,
    imbalanceRatio,
    imbalanceMode,
    minImbalanceVolume,
    minStackedLevels,
  ]);

  return <canvas ref={canvasRef} className="footprint-overlay" aria-label={`Live ${mode} footprint chart`} />;
}

function VolumeBubbleOverlay({
  container,
  chart,
  series,
  trades,
  interval,
  enabled,
}: {
  container: HTMLDivElement | null;
  chart: ReturnType<typeof createChart> | null;
  series: ReturnType<ReturnType<typeof createChart>["addCandlestickSeries"]> | null;
  trades: Trade[];
  interval: string;
  enabled: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !container || !chart || !series || !enabled) return;

    const paint = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = container.clientWidth;
      const height = container.clientHeight;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);

      const visibleTrades = trades.slice(-500);
      const notionals = visibleTrades.map(
        (trade) => Number(trade.price) * Number(trade.quantity),
      );
      const maximumNotional = Math.max(...notionals, 0);
      const bucketSeconds = chartIntervalSeconds(interval);

      visibleTrades.forEach((trade, index) => {
        const timestampMs = trade.timestamp_ms ?? Date.parse(trade.timestamp);
        const price = Number(trade.price);
        const notional = notionals[index];
        if (!Number.isFinite(timestampMs) || !Number.isFinite(price) || !Number.isFinite(notional)) {
          return;
        }

        const timestamp = timestampMs / 1000;
        const bucket = Math.floor(timestamp / bucketSeconds) * bucketSeconds;
        const x = chart.timeScale().timeToCoordinate(bucket as UTCTimestamp);
        const y = series.priceToCoordinate(price);
        if (x === null || y === null || y < 0 || y > height) return;

        const nextX = chart.timeScale().timeToCoordinate(
          (bucket + bucketSeconds) as UTCTimestamp,
        );
        const previousX = chart.timeScale().timeToCoordinate(
          (bucket - bucketSeconds) as UTCTimestamp,
        );
        const fallbackWidth = Math.abs(x - (previousX ?? x - 8)) || 8;
        const widthPerBar = Math.max(2, Math.abs((nextX ?? x + fallbackWidth) - x));
        const tradeX = x + Math.min(
          Math.max(timestamp - bucket, 0) / bucketSeconds,
          1,
        ) * widthPerBar;
        const radius = volumeBubbleRadius(notional, maximumNotional);
        if (!radius) return;

        const color = trade.buyer_aggressor
          ? "rgba(39, 201, 139, 0.38)"
          : "rgba(240, 102, 120, 0.38)";
        context.beginPath();
        context.arc(tradeX, y, radius, 0, Math.PI * 2);
        context.fillStyle = color;
        context.fill();
        context.lineWidth = 1;
        context.strokeStyle = trade.buyer_aggressor ? "#27c98b" : "#f06678";
        context.stroke();
      });
    };

    const resizeObserver = new ResizeObserver(paint);
    resizeObserver.observe(container);
    chart.timeScale().subscribeVisibleTimeRangeChange(paint);
    paint();
    return () => {
      resizeObserver.disconnect();
      chart.timeScale().unsubscribeVisibleTimeRangeChange(paint);
    };
  }, [container, chart, series, trades, interval, enabled]);

  return enabled ? (
    <canvas className="volume-bubble-overlay" ref={canvasRef} aria-label="Aggressive trade volume bubbles" />
  ) : null;
}

function FootprintTotals({ bars }: { bars: FootprintBar[] }) {
  const visible = bars.slice(-18);
  if (!visible.length) return null;

  return (
    <div className="footprint-totals" aria-label="Footprint totals by bar">
      {[
        { label: "VOL", value: (bar: FootprintBar) => bar.buy + bar.sell },
        { label: "DELTA", value: (bar: FootprintBar) => bar.delta },
        { label: "DELTA %", value: (bar: FootprintBar) => calculateDeltaPercentage(bar) },
        {
          label: "BUY %",
          value: (bar: FootprintBar) =>
            bar.buy + bar.sell === 0 ? 0 : (bar.buy / (bar.buy + bar.sell)) * 100,
        },
      ].map((row) => (
        <div
          className="footprint-total-row"
          key={row.label}
          style={{ gridTemplateColumns: `34px repeat(${visible.length}, minmax(0, 1fr))` }}
        >
          <strong>{row.label}</strong>
          {visible.map((bar) => {
            const value = row.value(bar);
            return (
              <span
                className={
                  row.label === "DELTA" || row.label === "DELTA %"
                    ? (value >= 0 ? "bid-text" : "ask-text")
                    : ""
                }
                key={`${row.label}-${bar.time}`}
                title={new Date(bar.time * 1000).toLocaleString()}
              >
                {row.label === "BUY %"
                  ? `${value.toFixed(0)}%`
                  : row.label === "DELTA %"
                    ? `${value > 0 ? "+" : ""}${value.toFixed(1)}%`
                    : compactVolume(value)}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function FootprintDeltaPanel({ bars }: { bars: FootprintBar[] }) {
  const visible = bars.slice(-48);
  if (!visible.length) return null;

  const cumulative: number[] = [];
  visible.reduce((total, bar) => {
    const next = total + bar.delta;
    cumulative.push(next);
    return next;
  }, 0);
  const minCvd = Math.min(...cumulative);
  const maxCvd = Math.max(...cumulative);
  const cvdRange = Math.max(maxCvd - minCvd, 1);
  const maxDelta = Math.max(...visible.map((bar) => Math.abs(bar.delta)), 1);
  const slot = 1000 / visible.length;
  const points = cumulative
    .map((value, index) => {
      const x = (index + 0.5) * slot;
      const y = 45 - ((value - minCvd) / cvdRange) * 40;
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <div className="footprint-delta-panel" aria-label="Footprint delta and cumulative delta">
      <div className="footprint-delta-heading">
        <strong>DELTA / CVD</strong>
        <span>VISIBLE CVD {compactVolume(cumulative[cumulative.length - 1])}</span>
      </div>
      <svg viewBox="0 0 1000 50" preserveAspectRatio="none" role="img" aria-label="Delta histogram and cumulative delta line">
        <line x1="0" x2="1000" y1="25" y2="25" stroke="#394454" strokeWidth="1" />
        {visible.map((bar, index) => {
          const barHeight = Math.max(1, (Math.abs(bar.delta) / maxDelta) * 20);
          const x = (index + 0.5) * slot;
          return (
            <rect
              key={bar.time}
              x={x - Math.min(7, slot * 0.32)}
              y={bar.delta >= 0 ? 25 - barHeight : 25}
              width={Math.min(14, slot * 0.64)}
              height={barHeight}
              fill={bar.delta >= 0 ? "#29c98b" : "#f06678"}
              opacity="0.76"
            />
          );
        })}
        <polyline points={points} fill="none" stroke="#f5c451" strokeWidth="2" />
      </svg>
    </div>
  );
}

function LiquidityOverlay({
  container,
  chart,
  series,
  frames,
  enabled,
  interval,
}: {
  container: HTMLDivElement | null;
  chart: ReturnType<typeof createChart> | null;
  series: ReturnType<ReturnType<typeof createChart>["addCandlestickSeries"]> | null;
  frames: HeatmapFrame[];
  enabled: boolean;
  interval: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !container || !chart || !series || !enabled) return;

    const paint = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = container.clientWidth;
      const height = container.clientHeight;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);

      const visibleFrames = frames.slice(-160);
      if (!visibleFrames.length) return;
      const quantities = visibleFrames.flatMap((frame) => [
        ...frame.bids.map(([, quantity]) => Number(quantity)),
        ...frame.asks.map(([, quantity]) => Number(quantity)),
      ]);
      const maxQuantity = Math.max(...quantities, 1);
      const plotHeight = height - 12;
      const intervalUnit = interval.slice(-1);
      const intervalCount = Number(interval.slice(0, -1));
      const intervalSeconds =
        intervalCount *
        (intervalUnit === "s" ? 1 : intervalUnit === "m" ? 60 : intervalUnit === "h" ? 3600 : 86400);
      const frameX = (timestampMs: number) => {
        const time = Math.floor(timestampMs / 1000);
        const bucket = Math.floor(time / intervalSeconds) * intervalSeconds;
        const x = chart.timeScale().timeToCoordinate(bucket as UTCTimestamp);
        if (x === null) return null;
        const nextX = chart.timeScale().timeToCoordinate(
          (bucket + intervalSeconds) as UTCTimestamp,
        );
        const previousX = chart.timeScale().timeToCoordinate(
          (bucket - intervalSeconds) as UTCTimestamp,
        );
        const width = Math.abs(x - (previousX ?? x - 8)) || 8;
        const endX = nextX ?? x + width;
        return x + (endX - x) * ((time - bucket) / intervalSeconds);
      };

      visibleFrames.forEach((frame, index) => {
        const x = frameX(frame.timestamp_ms);
        if (x === null) return;
        const nextFrame = visibleFrames[index + 1];
        const nextX = nextFrame ? frameX(nextFrame.timestamp_ms) : null;
        const cellWidth = Math.max(2, Math.min(12, Math.abs((nextX ?? x + 5) - x) + 1));

        const drawLevels = (levels: DepthSide, side: "bid" | "ask") => {
          levels.forEach(([priceText, quantityText]) => {
            const y = series.priceToCoordinate(Number(priceText));
            if (y === null || y < 0 || y > plotHeight) return;
            const intensity = Math.min(Number(quantityText) / maxQuantity, 1);
            const alpha = 0.04 + intensity * 0.38;
            context.fillStyle =
              side === "bid"
                ? `rgba(30, 210, 135, ${alpha})`
                : `rgba(255, 65, 110, ${alpha})`;
            context.fillRect(x - cellWidth / 2, y - 3, cellWidth, 6);
          });
        };
        drawLevels(frame.bids, "bid");
        drawLevels(frame.asks, "ask");
      });
    };

    paint();
    const resizeObserver = new ResizeObserver(paint);
    resizeObserver.observe(container);
    chart.timeScale().subscribeVisibleTimeRangeChange(paint);
    return () => {
      resizeObserver.disconnect();
      chart.timeScale().unsubscribeVisibleTimeRangeChange(paint);
    };
  }, [container, chart, series, frames, enabled]);

  return <canvas ref={canvasRef} className="liquidity-overlay" aria-hidden="true" />;
}

function VolumeProfileOverlay({
  container,
  chart,
  series,
  profiles,
  levels,
  developingPoc,
  nakedPocs,
  frvpRange,
  anchorSelecting,
  anchorTime,
}: {
  container: HTMLDivElement | null;
  chart: ReturnType<typeof createChart> | null;
  series: ReturnType<ReturnType<typeof createChart>["addCandlestickSeries"]> | null;
  profiles: VolumeProfileView[];
  levels: ProfileLevelSelection;
  developingPoc: number | null;
  nakedPocs: number[];
  frvpRange: FixedRange | null;
  anchorSelecting: boolean;
  anchorTime: number | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !container || !chart || !series) return;

    const paint = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = container.clientWidth;
      const height = container.clientHeight;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);

      const timeScale = chart.timeScale();
      const plotHeight = Math.max(height - 24, 1);
      const profileRight = Math.max(width - 72, 0);
      if (frvpRange) {
        const startX = timeScale.timeToCoordinate(frvpRange.start as UTCTimestamp);
        const endX = frvpRange.end === null
          ? null
          : timeScale.timeToCoordinate(frvpRange.end as UTCTimestamp);
        if (startX !== null && frvpRange.end === null) {
          context.strokeStyle = volumeProfileColors.frvp;
          context.setLineDash([4, 4]);
          context.beginPath();
          context.moveTo(startX, 0);
          context.lineTo(startX, plotHeight);
          context.stroke();
          context.setLineDash([]);
          context.fillStyle = volumeProfileColors.frvp;
          context.font = "10px sans-serif";
          context.fillText("Select end candle", Math.min(startX + 6, width - 110), 16);
        } else if (startX !== null && endX !== null) {
          const left = Math.min(startX, endX);
          const right = Math.max(startX, endX);
          context.fillStyle = "rgba(245, 196, 81, 0.08)";
          context.fillRect(left, 0, Math.max(right - left, 2), plotHeight);
          context.strokeStyle = "rgba(245, 196, 81, 0.7)";
          context.setLineDash([4, 4]);
          context.strokeRect(left, 1, Math.max(right - left, 2), plotHeight - 2);
          context.setLineDash([]);
        }
      }

      if (anchorSelecting || anchorTime !== null) {
        const anchorX = anchorTime === null
          ? null
          : timeScale.timeToCoordinate(anchorTime as UTCTimestamp);
        if (anchorX !== null) {
          context.strokeStyle = volumeProfileColors.anchored;
          context.setLineDash([3, 3]);
          context.beginPath();
          context.moveTo(anchorX, 0);
          context.lineTo(anchorX, plotHeight);
          context.stroke();
          context.setLineDash([]);
        }
        if (anchorSelecting) {
          context.fillStyle = volumeProfileColors.anchored;
          context.font = "10px sans-serif";
          context.fillText(
            "Click a candle to anchor profile",
            Math.min((anchorX ?? 8) + 6, width - 170),
            32,
          );
        }
      }

      const laneWidth = profiles.length
        ? Math.max(12, Math.min(76, (profileRight - 8) / profiles.length))
        : 0;
      const shortLabels: Record<VolumeProfileViewId, string> = {
        vrvp: "VRVP",
        session: "SESSION",
        daily: "DAILY",
        weekly: "WEEKLY",
        monthly: "MONTHLY",
        composite: "COMP",
        anchored: "ANCHOR",
        frvp: "FRVP",
      };
      profiles.forEach((view, index) => {
        const profileLevels = view.profile.levels;
        if (!profileLevels.length) {
          context.fillStyle = view.color;
          context.font = "8px Consolas, monospace";
          context.textAlign = "right";
          context.fillText(`${shortLabels[view.id]} · no volume`, profileRight - index * laneWidth, 24);
          context.textAlign = "left";
          return;
        }
        const maxVolume = profileLevels.reduce(
          (maximum, level) => Math.max(maximum, level.volume),
          1,
        );
        const laneRight = profileRight - index * laneWidth;
        const maxWidth = Math.max(laneWidth - 7, 5);
        context.fillStyle = view.color;
        context.font = "7px Consolas, monospace";
        context.textAlign = "right";
        context.fillText(
          `${shortLabels[view.id]}${view.profile.estimated ? "*" : ""}${view.partial ? "~" : ""}`,
          laneRight - 2,
          12,
        );
        context.textAlign = "left";

        profileLevels.forEach((level, levelIndex) => {
          const y = series.priceToCoordinate(level.price);
          if (y === null || y < 0 || y > plotHeight) return;
          const adjacentPrice =
            profileLevels[levelIndex + 1]?.price ??
            profileLevels[levelIndex - 1]?.price ??
            level.price + 1;
          const cellHeight = Math.max(2, Math.min(18, Math.abs(
            (series.priceToCoordinate(adjacentPrice) ?? y - 6) - y,
          ) - 1));
          const totalWidth = (level.volume / maxVolume) * maxWidth;
          const sellWidth = level.volume ? (level.sell / level.volume) * totalWidth : 0;
          const buyWidth = totalWidth - sellWidth;
          context.fillStyle = "rgba(240, 75, 104, 0.72)";
          context.fillRect(laneRight - totalWidth, y - cellHeight / 2, sellWidth, cellHeight);
          context.fillStyle = "rgba(25, 199, 132, 0.72)";
          context.fillRect(laneRight - buyWidth, y - cellHeight / 2, buyWidth, cellHeight);
          if (levels.poc && view.levels && level.price === view.levels.poc.price) {
            context.strokeStyle = view.color;
            context.lineWidth = 1;
            context.strokeRect(laneRight - totalWidth, y - cellHeight / 2, totalWidth, cellHeight);
          }
        });

        const drawLevel = (price: number, label: string, dashed = false) => {
          const y = series.priceToCoordinate(price);
          if (y === null || y < 0 || y > plotHeight) return;
          context.strokeStyle = view.color;
          context.lineWidth = label.endsWith("POC") ? 1.4 : 1;
          context.setLineDash(dashed ? [3, 3] : []);
          context.beginPath();
          context.moveTo(4, y);
          context.lineTo(profileRight, y);
          context.stroke();
          context.setLineDash([]);
          context.fillStyle = view.color;
          context.font = "7px Consolas, monospace";
          context.textAlign = "left";
          context.fillText(`${shortLabels[view.id]} ${label}`, 6, Math.max(8, y - 2));
        };
        if (view.levels) {
          if (levels.poc) drawLevel(view.levels.poc.price, "POC");
          if (levels.vah) drawLevel(view.levels.vah.price, "VAH", true);
          if (levels.val) drawLevel(view.levels.val.price, "VAL", true);
          if (levels.hvn) view.levels.highVolumeNodes.forEach((node) => drawLevel(node.price, "HVN", true));
          if (levels.lvn) view.levels.lowVolumeNodes.forEach((node) => drawLevel(node.price, "LVN", true));
        }
      });

      if (levels.developingPoc && developingPoc !== null) {
        const y = series.priceToCoordinate(developingPoc);
        if (y !== null && y >= 0 && y <= plotHeight) {
          context.strokeStyle = "#ffffff";
          context.lineWidth = 1.5;
          context.setLineDash([5, 3]);
          context.beginPath();
          context.moveTo(4, y);
          context.lineTo(profileRight, y);
          context.stroke();
          context.setLineDash([]);
          context.fillStyle = "#ffffff";
          context.font = "8px Consolas, monospace";
          context.fillText("DEVELOPING POC", 6, Math.max(8, y - 2));
        }
      }
      if (levels.nakedPoc) {
        nakedPocs.forEach((price) => {
          const y = series.priceToCoordinate(price);
          if (y === null || y < 0 || y > plotHeight) return;
          context.strokeStyle = "#ffb36b";
          context.lineWidth = 1;
          context.setLineDash([2, 4]);
          context.beginPath();
          context.moveTo(4, y);
          context.lineTo(profileRight, y);
          context.stroke();
          context.setLineDash([]);
          context.fillStyle = "#ffb36b";
          context.font = "8px Consolas, monospace";
          context.fillText("NAKED POC", 6, Math.max(8, y - 2));
        });
      }
    };

    paint();
    const resizeObserver = new ResizeObserver(paint);
    resizeObserver.observe(container);
    chart.timeScale().subscribeVisibleTimeRangeChange(paint);
    return () => {
      resizeObserver.disconnect();
      chart.timeScale().unsubscribeVisibleTimeRangeChange(paint);
    };
  }, [
    container,
    chart,
    series,
    profiles,
    levels,
    developingPoc,
    nakedPocs,
    frvpRange,
    anchorSelecting,
    anchorTime,
  ]);

  const hasOverlay =
    profiles.length > 0 ||
    frvpRange !== null ||
    anchorSelecting ||
    anchorTime !== null ||
    (levels.developingPoc && developingPoc !== null) ||
    (levels.nakedPoc && nakedPocs.length > 0);
  return hasOverlay
    ? (
      <canvas
        ref={canvasRef}
        className="volume-profile-overlay"
        aria-label={`Volume profile overlays: ${profiles.map((profile) => profile.label).join(", ") || "levels"}`}
      />
    )
    : null;
}

function RSIIndicatorPanel({
  chart,
  candles,
  period,
}: {
  chart: ReturnType<typeof createChart> | null;
  candles: Candle[];
  period: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const points = useMemo(() => calculateRSI(candles, period), [candles, period]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent || !chart) return;
    const paint = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = parent.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) return;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      const plotHeight = height - 8;
      const priceAxisWidth = 52;
      const yFor = (value: number) => 4 + ((100 - value) / 100) * plotHeight;
      context.font = "8px Consolas, monospace";
      context.textAlign = "right";
      [70, 50, 30].forEach((value) => {
        const y = yFor(value);
        context.strokeStyle = value === 50 ? "#252f3b" : "#37404a";
        context.setLineDash(value === 50 ? [] : [3, 3]);
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(width - priceAxisWidth, y);
        context.stroke();
        context.fillStyle = "#8793a4";
        context.fillText(String(value), width - 8, y - 2);
      });
      context.setLineDash([]);
      context.beginPath();
      let started = false;
      for (const point of points) {
        const x = chart.timeScale().timeToCoordinate(point.time as UTCTimestamp);
        if (x === null) {
          started = false;
          continue;
        }
        const y = yFor(point.value);
        if (!started) {
          context.moveTo(x, y);
          started = true;
        } else {
          context.lineTo(x, y);
        }
      }
      context.strokeStyle = "#d88bff";
      context.lineWidth = 1.5;
      context.stroke();
    };
    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(parent);
    chart.timeScale().subscribeVisibleTimeRangeChange(paint);
    return () => {
      observer.disconnect();
      chart.timeScale().unsubscribeVisibleTimeRangeChange(paint);
    };
  }, [chart, points]);

  return (
    <section className="indicator-subpanel" aria-label={`RSI ${period} indicator panel`}>
      <header><strong>RSI {period}</strong><span>Wilder · 30 / 70</span></header>
      <canvas ref={canvasRef} aria-label={`Relative Strength Index with ${period} period`} />
    </section>
  );
}

function OpeningRangeOverlay({
  container,
  chart,
  series,
  candles,
  rangeMinutes,
  enabled,
}: {
  container: HTMLDivElement | null;
  chart: ReturnType<typeof createChart> | null;
  series: ReturnType<ReturnType<typeof createChart>["addCandlestickSeries"]> | null;
  candles: Candle[];
  rangeMinutes: number;
  enabled: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ranges = useMemo(
    () => calculateOpeningRange(candles, rangeMinutes),
    [candles, rangeMinutes],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !container || !chart || !series || !enabled) return;
    const paint = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = container.clientWidth;
      const height = container.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      const grouped = new Map<number, typeof ranges>();
      ranges.forEach((range) => {
        const session = grouped.get(range.rangeStart) ?? [];
        session.push(range);
        grouped.set(range.rangeStart, session);
      });
      const sessions = [...grouped.entries()];
      sessions.forEach(([, session], index) => {
        const first = session[0];
        const last = session[session.length - 1];
        const startX = chart.timeScale().timeToCoordinate(first.time as UTCTimestamp);
        const nextSessionX = sessions[index + 1]
          ? chart.timeScale().timeToCoordinate(sessions[index + 1][0] as UTCTimestamp)
          : null;
        const lastX = chart.timeScale().timeToCoordinate(last.time as UTCTimestamp);
        const endX = nextSessionX ?? (lastX === null ? null : Math.max(lastX, width - 54));
        if (startX === null || endX === null) return;
        const highY = series.priceToCoordinate(first.high);
        const lowY = series.priceToCoordinate(first.low);
        if (highY === null || lowY === null) return;
        context.setLineDash([5, 4]);
        context.lineWidth = 1;
        context.strokeStyle = "#f0b90b";
        [highY, lowY].forEach((y) => {
          context.beginPath();
          context.moveTo(startX, y);
          context.lineTo(Math.max(startX, endX), y);
          context.stroke();
        });
        context.setLineDash([]);
        context.fillStyle = "#f0b90b";
        context.font = "8px Consolas, monospace";
        context.fillText("ORH", startX + 4, highY - 3);
        context.fillText("ORL", startX + 4, lowY + 10);
      });
    };
    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(container);
    chart.timeScale().subscribeVisibleTimeRangeChange(paint);
    return () => {
      observer.disconnect();
      chart.timeScale().unsubscribeVisibleTimeRangeChange(paint);
    };
  }, [container, chart, series, ranges, enabled]);

  return enabled ? <canvas ref={canvasRef} className="orb-overlay" aria-label="Confirmed UTC opening range high and low" /> : null;
}

export function LiveTradingChart({ onPaperTrade }: { onPaperTrade: (intent: PaperOrderIntent) => void }) {
  const [mobilePanel, setMobilePanel] = useState<"chart" | "book" | "trades">("chart");
  const [market, setMarket] = useState<Market>("spot");
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [symbolInput, setSymbolInput] = useState("BTCUSDT");
  const [symbolsByMarket, setSymbolsByMarket] = useState<Record<Market, string[]>>({
    spot: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"],
    futures: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XAUUSDT"],
  });
  const [interval, setInterval] = useState("1m");
  const [dataSource, setDataSource] = useState<"binance" | "vantage" | "exness">("binance");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyExhausted, setHistoryExhausted] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [flow, setFlow] = useState<FlowMessage | null>(null);
  const [chartTrades, setChartTrades] = useState<Trade[]>([]);
  const [streamState, setStreamState] = useState("connecting");
  const [heatmapEnabled, setHeatmapEnabled] = useState(
    () => !window.matchMedia("(max-width: 650px)").matches,
  );
  const [chartMode, setChartMode] = useState<"footprint" | "candles">("candles");
  const [footprintMode, setFootprintMode] = useState<FootprintDisplayMode>("pro");
  const [showPoc, setShowPoc] = useState(true);
  const [showImbalance, setShowImbalance] = useState(true);
  const [showDeltaPanel, setShowDeltaPanel] = useState(true);
  const [showAbsorption, setShowAbsorption] = useState(false);
  const [showExhaustion, setShowExhaustion] = useState(false);
  const [showUnfinishedAuction, setShowUnfinishedAuction] = useState(false);
  const [imbalanceRatio, setImbalanceRatio] = useState(3);
  const [imbalanceMode, setImbalanceMode] =
    useState<FootprintImbalanceMode>("diagonal");
  const [minImbalanceVolume, setMinImbalanceVolume] = useState(0.01);
  const [minStackedLevels, setMinStackedLevels] = useState(3);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const [volumeBubblesEnabled, setVolumeBubblesEnabled] = useState(false);
  const [selectedIndicators, setSelectedIndicators] = useState<
    Record<SelectableIndicator, boolean>
  >({
    VWAP: false,
    RSI: false,
    SUPERTREND: false,
    BB: false,
    ORB: false,
    SMA: false,
    EMA: false,
    WMA: false,
    VWMA: false,
    RMA: false,
    HMA: false,
  });
  const [indicatorPeriods, setIndicatorPeriods] =
    useState<Record<ConfigurableIndicator, number>>({
      ...defaultPeriods,
      RSI: 14,
      SUPERTREND: 10,
      BB: 20,
    });
  const [supertrendMultiplier, setSupertrendMultiplier] = useState(3);
  const [bollingerDeviation, setBollingerDeviation] = useState(2);
  const [openingRangeMinutes, setOpeningRangeMinutes] = useState(15);
  const [frvpRange, setFrvpRange] = useState<FixedRange | null>(null);
  const [frvpSelecting, setFrvpSelecting] = useState(false);
  const [volumeProfileIndicators, setVolumeProfileIndicators] = useState<
    Record<VolumeProfileIndicator, boolean>
  >({
    vrvp: false,
    session: false,
    daily: false,
    weekly: false,
    monthly: false,
    composite: false,
    anchored: false,
  });
  const [profileLevelSelection, setProfileLevelSelection] = useState<ProfileLevelSelection>({
    poc: true,
    vah: false,
    val: false,
    hvn: false,
    lvn: false,
    developingPoc: false,
    nakedPoc: false,
  });
  const [anchoredSelecting, setAnchoredSelecting] = useState(false);
  const [anchorTime, setAnchorTime] = useState<number | null>(null);
  const [visibleProfileRange, setVisibleProfileRange] = useState<ProfileTimeRange | null>(null);
  const [chartReady, setChartReady] = useState(false);
  const [indicatorMenuPosition, setIndicatorMenuPosition] = useState({ top: 0, left: 0 });
  const indicatorButtonRef = useRef<HTMLButtonElement>(null);
  const chartHostRef = useRef<HTMLDivElement>(null);
  const [chartHost, setChartHost] = useState<HTMLDivElement | null>(null);
  const [floatingProfileCollapsed, setFloatingProfileCollapsed] = useState(
    () => typeof window.matchMedia === "function" && window.matchMedia("(max-width: 650px)").matches,
  );
  const [floatingProfilePosition, setFloatingProfilePosition] = useState({ left: 10, top: 38 });
  const floatingProfileDragRef = useRef<{
    pointerX: number;
    pointerY: number;
    left: number;
    top: number;
  } | null>(null);
  const chartRef = useRef<ReturnType<typeof createChart> | null>(null);
  const chartModeRef = useRef(chartMode);
  const chartTradesRef = useRef<Trade[]>([]);
  const lastTradeFeedUpdateRef = useRef(0);
  const candlesRef = useRef<Candle[]>([]);
  const candleSeriesRef = useRef<ReturnType<ReturnType<typeof createChart>["addCandlestickSeries"]> | null>(null);
  const volumeSeriesRef = useRef<ReturnType<ReturnType<typeof createChart>["addHistogramSeries"]> | null>(null);
  const indicatorSeriesRef = useRef<
    Map<string, ReturnType<ReturnType<typeof createChart>["addLineSeries"]>>
  >(new Map());

  useEffect(() => {
    fetch(getApiUrl("/api/v1/market/symbols"))
      .then((response) => {
        if (!response.ok) throw new Error(`Request failed: ${response.status}`);
        return response.json();
      })
      .then((data: { symbols_by_market: Record<Market, string[]> }) => {
        setSymbolsByMarket(data.symbols_by_market);
      })
      .catch(() => {
        // Keep the built-in watchlist available if the symbols endpoint is unreachable.
      });
  }, []);

  useEffect(() => {
    chartModeRef.current = chartMode;
  }, [chartMode]);

  useEffect(() => {
    chartTradesRef.current = [];
    lastTradeFeedUpdateRef.current = 0;
    setChartTrades([]);
    setFlow(null);
  }, [market, symbol]);

  useEffect(() => {
    if (!flow || flow.market !== market || flow.symbol !== symbol) return;
    const mergedTrades = mergeTradeHistory(
      chartTradesRef.current,
      flow.analytics.recent_trades,
    );
    const newestCurrentTrade = chartTradesRef.current[chartTradesRef.current.length - 1];
    const newestFlowTrade =
      flow.analytics.recent_trades[flow.analytics.recent_trades.length - 1];
    if (newestFlowTrade && (!newestCurrentTrade || newestFlowTrade.id > newestCurrentTrade.id)) {
      lastTradeFeedUpdateRef.current = Date.now();
    }
    chartTradesRef.current = mergedTrades;
    setChartTrades(mergedTrades);
  }, [flow, market, symbol]);

  useEffect(() => {
    if (!interval.endsWith("s") || !chartTrades.length) return;
    const bars = aggregateTradeCandles(chartTrades, chartIntervalSeconds(interval));
    const latest = bars[bars.length - 1];
    if (!latest) return;

    const currentCandles = candlesRef.current;
    const currentLast = currentCandles[currentCandles.length - 1];
    if (currentLast && latest.time < currentLast.time) return;
    const nextCandles = currentLast?.time === latest.time
      ? [...currentCandles.slice(0, -1), latest]
      : [...currentCandles, latest];
    candlesRef.current = nextCandles;
    setCandles(nextCandles);
    candleSeriesRef.current?.update({
      time: latest.time as UTCTimestamp,
      open: latest.open,
      high: latest.high,
      low: latest.low,
      close: latest.close,
    });
    volumeSeriesRef.current?.update({
      time: latest.time as UTCTimestamp,
      value: latest.volume,
      color: latest.close >= latest.open
        ? "rgba(25,199,132,.48)"
        : "rgba(240,75,104,.48)",
    });
  }, [chartTrades, interval]);

  const bestBid = flow?.book.bids[0];
  const bestAsk = flow?.book.asks[0];
  const spread = bestBid && bestAsk ? Number(bestAsk[0]) - Number(bestBid[0]) : null;
  const profile = useMemo(() => flow?.analytics.volume_profile ?? [], [flow]);
  const footprintBars = useMemo(
    () => aggregateFootprintBars(flow?.analytics.footprint ?? [], interval),
    [flow?.analytics.footprint, interval],
  );
  const sessionProfile = useMemo(() => {
    if (!candles.length) return null;
    const latestTime = candles[candles.length - 1].time;
    const sessionStart = getUtcPeriodBounds(latestTime, "day").start;
    return calculateFixedRangeVolumeProfile(
      interval.endsWith("s") ? [] : footprintBars,
      sessionStart,
      latestTime,
      candles,
    );
  }, [candles, footprintBars, interval]);
  const terminalProfileLevels = useMemo(() => {
    const levels: VolumeProfileLevel[] = sessionProfile?.levels.length
      ? sessionProfile.levels
      : profile.map((level) => ({
          price: Number(level.price),
          buy: Number(level.buy),
          sell: Number(level.sell),
          volume: Number(level.volume),
          delta: Number(level.delta),
        }));
    const currentPrice = candles.length ? candles[candles.length - 1].close : Number.NaN;
    return selectVolumeProfileWindow(levels, currentPrice);
  }, [candles, profile, sessionProfile]);
  const terminalProfileMaxVolume = Math.max(
    1,
    ...terminalProfileLevels.map((level) => level.volume),
  );
  const terminalProfileDisplayLevels = useMemo(() => {
    if (terminalProfileLevels.length <= 24) return terminalProfileLevels;
    const sampled: VolumeProfileLevel[] = [];
    const step = (terminalProfileLevels.length - 1) / 23;
    for (let index = 0; index < 24; index += 1) {
      sampled.push(terminalProfileLevels[Math.round(index * step)]);
    }
    return sampled;
  }, [terminalProfileLevels]);
  const terminalProfileMetrics = useMemo(
    () => calculateVolumeProfileLevels(terminalProfileLevels),
    [terminalProfileLevels],
  );
  const terminalProfileStatus = useMemo(() => {
    if (!sessionProfile || !candles.length) return "LIVE";
    const sessionStart = getUtcPeriodBounds(candles[candles.length - 1].time, "day").start;
    const partial = candles[0].time > sessionStart;
    return `${sessionProfile.estimated ? "EST. " : ""}${partial ? "PARTIAL" : "SESSION"}`;
  }, [candles, sessionProfile]);
  const volumeProfileViews = useMemo(() => {
    if (!candles.length) return [];
    const views: VolumeProfileView[] = [];
    const latestTime = candles[candles.length - 1].time;
    const currentDay = getUtcPeriodBounds(latestTime, "day");
    const addProfile = (
      id: VolumeProfileViewId,
      label: string,
      start: number,
      end: number,
      partial = false,
    ) => {
      const profile = calculateFixedRangeVolumeProfile(footprintBars, start, end, candles);
      if (!profile.levels.length) return;
      views.push({
        id,
        label: partial ? `${label} (partial)` : label,
        color: volumeProfileColors[id],
        profile,
        levels: calculateVolumeProfileLevels(profile.levels),
        partial,
      });
    };

    if (volumeProfileIndicators.vrvp && visibleProfileRange) {
      addProfile("vrvp", "Visible Range", visibleProfileRange.start, visibleProfileRange.end);
    }
    if (volumeProfileIndicators.session) {
      addProfile(
        "session",
        "Session",
        currentDay.start,
        latestTime,
        candles[0].time > currentDay.start,
      );
    }
    if (volumeProfileIndicators.daily) {
      const dailyStart = currentDay.start - 86_400;
      addProfile(
        "daily",
        "Previous Daily",
        dailyStart,
        currentDay.start - 1,
        candles[0].time > dailyStart,
      );
    }
    if (volumeProfileIndicators.weekly) {
      const weekStart = getUtcPeriodBounds(latestTime, "week").start;
      addProfile(
        "weekly",
        "Weekly",
        weekStart,
        latestTime,
        candles[0].time > weekStart,
      );
    }
    if (volumeProfileIndicators.monthly) {
      const monthStart = getUtcPeriodBounds(latestTime, "month").start;
      addProfile(
        "monthly",
        "Monthly",
        monthStart,
        latestTime,
        candles[0].time > monthStart,
      );
    }
    if (volumeProfileIndicators.composite) {
      addProfile("composite", "Composite", candles[0].time, latestTime);
    }
    if (
      volumeProfileIndicators.anchored &&
      anchorTime !== null &&
      anchorTime <= latestTime
    ) {
      addProfile("anchored", "Anchored", anchorTime, latestTime);
    }
    if (frvpRange && frvpRange.end !== null) {
      addProfile("frvp", "Fixed Range", frvpRange.start, frvpRange.end);
    }
    return views;
  }, [
    candles,
    footprintBars,
    volumeProfileIndicators,
    visibleProfileRange,
    anchorTime,
    frvpRange,
  ]);
  const developingPoc = useMemo(() => {
    if (!profileLevelSelection.developingPoc || !candles.length) return null;
    const latestTime = candles[candles.length - 1].time;
    const start = getUtcPeriodBounds(latestTime, "day").start;
    const profile = calculateFixedRangeVolumeProfile(footprintBars, start, latestTime, candles);
    return calculateVolumeProfileLevels(profile.levels)?.poc.price ?? null;
  }, [candles, footprintBars, profileLevelSelection.developingPoc]);
  const nakedPocs = useMemo(() => {
    if (!profileLevelSelection.nakedPoc || !candles.length) return [];
    const latestTime = candles[candles.length - 1].time;
    const currentDayStart = getUtcPeriodBounds(latestTime, "day").start;
    const sessions = new Map<number, Candle[]>();
    candles.forEach((candle) => {
      const dayStart = getUtcPeriodBounds(candle.time, "day").start;
      if (dayStart >= currentDayStart) return;
      const sessionCandles = sessions.get(dayStart) ?? [];
      sessionCandles.push(candle);
      sessions.set(dayStart, sessionCandles);
    });
    const pocs: TimedPoc[] = [];
    sessions.forEach((sessionCandles, dayStart) => {
      const lastExpectedCandle = dayStart + 86_400 - chartIntervalSeconds(interval);
      if (
        sessionCandles[0].time > dayStart ||
        sessionCandles[sessionCandles.length - 1].time < lastExpectedCandle
      ) return;
      const profile = calculateFixedRangeVolumeProfile(
        footprintBars,
        dayStart,
        dayStart + 86_399,
        sessionCandles,
      );
      const poc = calculateVolumeProfileLevels(profile.levels)?.poc;
      if (poc) pocs.push({ price: poc.price, endTime: dayStart + 86_400 });
    });
    return findNakedPocLevels(pocs, candles);
  }, [candles, footprintBars, interval, profileLevelSelection.nakedPoc]);

  useEffect(() => {
    if (!chartReady || candles.length === 0) return;
    if (chartModeRef.current === "footprint") {
      chartRef.current?.timeScale().setVisibleLogicalRange({
        from: Math.max(0, candles.length - 30),
        to: candles.length + 2,
      });
    } else {
      chartRef.current?.timeScale().fitContent();
    }
  }, [chartMode, chartReady]);

  useEffect(() => {
    volumeSeriesRef.current?.applyOptions({ visible: chartMode === "candles" });
  }, [chartMode, chartReady]);

  useEffect(() => {
    if (!chartHostRef.current) return;
    setChartHost(chartHostRef.current);
    const chart = createChart(chartHostRef.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#0b0f16" },
        textColor: "#8c98a9",
        fontFamily: "Inter, Segoe UI, sans-serif",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: "rgba(45, 54, 68, 0.32)" },
        horzLines: { color: "rgba(45, 54, 68, 0.42)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#7f8da2", labelBackgroundColor: "#273449" },
        horzLine: { color: "#7f8da2", labelBackgroundColor: "#273449" },
      },
      rightPriceScale: { borderColor: "#26303d", scaleMargins: { top: 0.08, bottom: 0.23 } },
      timeScale: { borderColor: "#26303d", timeVisible: true, secondsVisible: false },
      localization: { locale: navigator.language },
    });
    const candleSeries = chart.addCandlestickSeries({
      upColor: "#19c784",
      downColor: "#f04b68",
      borderUpColor: "#19c784",
      borderDownColor: "#f04b68",
      wickUpColor: "#19c784",
      wickDownColor: "#f04b68",
      priceLineColor: "#c5d0df",
      lastValueVisible: true,
    });
    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
      color: "rgba(55, 126, 190, 0.55)",
      base: 0,
    });
    const indicatorSeries = new Map<string, ReturnType<typeof chart.addLineSeries>>();
    ([
      "VWAP",
      ...movingAverageTypes,
      "SUPER_UP",
      "SUPER_DOWN",
      "BB_UPPER",
      "BB_MIDDLE",
      "BB_LOWER",
    ] as const).forEach((name) => {
      const isSupertrend = name.startsWith("SUPER_");
      const isBand = name.startsWith("BB_");
      indicatorSeries.set(
        name,
        chart.addLineSeries({
          color: isSupertrend
            ? name === "SUPER_UP" ? "#27c98b" : "#f06678"
            : isBand
              ? name === "BB_MIDDLE" ? "#99baf2" : indicatorColors.BB
              : indicatorColors[name as "VWAP" | MovingAverageType],
          lineWidth: name === "BB_MIDDLE" ? 1 : 2,
          title: name,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          visible: false,
        }),
      );
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
      borderVisible: false,
    });
    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    indicatorSeriesRef.current = indicatorSeries;
    setChartReady(true);

    return () => {
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      indicatorSeriesRef.current.clear();
      setChartReady(false);
    };
  }, []);

  useEffect(() => {
    const timeScale = chartRef.current?.timeScale();
    if (!chartReady || !candles.length || !timeScale) {
      setVisibleProfileRange(null);
      return;
    }

    const updateVisibleRange = () => {
      const logicalRange = timeScale.getVisibleLogicalRange();
      if (!logicalRange) return;
      const startIndex = Math.min(
        candles.length - 1,
        Math.max(0, Math.floor(logicalRange.from)),
      );
      const endIndex = Math.min(
        candles.length - 1,
        Math.max(startIndex, Math.ceil(logicalRange.to)),
      );
      const nextRange = {
        start: candles[startIndex].time,
        end: candles[endIndex].time,
      };
      setVisibleProfileRange((current) =>
        current?.start === nextRange.start && current.end === nextRange.end
          ? current
          : nextRange,
      );
    };

    updateVisibleRange();
    timeScale.subscribeVisibleLogicalRangeChange(updateVisibleRange);
    return () => timeScale.unsubscribeVisibleLogicalRangeChange(updateVisibleRange);
  }, [chartReady, candles]);

  useEffect(() => {
    if (!chartReady) return;
    const lines = indicatorSeriesRef.current;
    const vwapSeries = lines.get("VWAP");
    const vwapData = selectedIndicators.VWAP ? calculateVWAP(candles) : [];
    vwapSeries?.applyOptions({ visible: selectedIndicators.VWAP, title: "VWAP" });
    vwapSeries?.setData(vwapData.map((point) => ({
      time: point.time as UTCTimestamp,
      value: point.value,
    })));

    movingAverageTypes.forEach((type) => {
      const active = selectedIndicators[type];
      const series = lines.get(type);
      series?.applyOptions({
        visible: active,
        title: `${type} ${indicatorPeriods[type]}`,
      });
      const points = active
        ? calculateMovingAverage(candles, type, indicatorPeriods[type])
        : [];
      series?.setData(points.map((point) => ({
        time: point.time as UTCTimestamp,
        value: point.value,
      })));
    });
    const supertrendPoints = selectedIndicators.SUPERTREND
      ? calculateSupertrend(
          candles,
          indicatorPeriods.SUPERTREND,
          supertrendMultiplier,
        )
      : [];
    ([
      ["SUPER_UP", "up"],
      ["SUPER_DOWN", "down"],
    ] as const).forEach(([name, direction]) => {
      const series = lines.get(name);
      series?.applyOptions({
        visible: selectedIndicators.SUPERTREND,
        title: `Supertrend ${indicatorPeriods.SUPERTREND} ${supertrendMultiplier}`,
      });
      series?.setData(supertrendPoints.map((point) =>
        point.direction === direction
          ? { time: point.time as UTCTimestamp, value: point.value }
          : { time: point.time as UTCTimestamp },
      ));
    });

    const bands = selectedIndicators.BB
      ? calculateBollingerBands(
          candles,
          indicatorPeriods.BB,
          bollingerDeviation,
        )
      : [];
    ([
      ["BB_UPPER", "upper"],
      ["BB_MIDDLE", "middle"],
      ["BB_LOWER", "lower"],
    ] as const).forEach(([name, field]) => {
      const series = lines.get(name);
      series?.applyOptions({
        visible: selectedIndicators.BB,
        title: `BB ${indicatorPeriods.BB} ${bollingerDeviation}σ`,
      });
      series?.setData(bands.map((point) => ({
        time: point.time as UTCTimestamp,
        value: point[field],
      })));
    });
  }, [
    chartReady,
    candles,
    selectedIndicators,
    indicatorPeriods,
    supertrendMultiplier,
    bollingerDeviation,
  ]);

  useEffect(() => {
    if (!chartReady || !candleSeriesRef.current || !volumeSeriesRef.current) return;
    let active = true;
    let loadingOlder = false;
    let hasOlderHistory = true;
    let loadedCandles: Candle[] = [];
    let loadedTrades: Trade[] = [];
    const isSecondInterval = interval.endsWith("s");
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const timeScale = chartRef.current?.timeScale();
    candlesRef.current = [];
    candleSeries.setData([]);
    volumeSeries.setData([]);
    setCandles([]);
    setHistoryLoading(false);
    setHistoryExhausted(false);
    setHistoryError("");
    setStreamState("connecting");

    const setSeriesData = (data: Candle[]) => {
      candleSeries.setData(data.map((candle) => ({
        time: candle.time as UTCTimestamp,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
      })));
      volumeSeries.setData(data.map((candle) => ({
        time: candle.time as UTCTimestamp,
        value: candle.volume,
        color: candle.close >= candle.open ? "rgba(25,199,132,.48)" : "rgba(240,75,104,.48)",
      })));
      candlesRef.current = data;
    };

    const loadOlderCandles = async () => {
      if (dataSource !== "binance") {
        hasOlderHistory = false;
        setHistoryExhausted(true);
        setHistoryError("Older MT5 history is available only when the connector ingests and stores it.");
        return;
      }
      if (!active || loadingOlder || !hasOlderHistory || !loadedCandles.length) return;
      loadingOlder = true;
      setHistoryLoading(true);
      setHistoryError("");
      try {
        const endTime = loadedCandles[0].time * 1000 - 1;
        if (isSecondInterval) {
          const response = await fetch(
            getApiUrl(`/api/v1/market/${market}/trades/${symbol}?limit=1000&endTime=${endTime}`),
          );
          if (!response.ok) {
            throw new Error(`Historical aggregate-trade request failed (${response.status})`);
          }
          const result = (await response.json()) as { trades: Trade[] };
          if (!active) return;
          const olderTrades = result.trades.filter((trade) => {
            const timestampMs = trade.timestamp_ms ?? Date.parse(trade.timestamp);
            return timestampMs < loadedCandles[0].time * 1000;
          });
          if (!olderTrades.length) {
            hasOlderHistory = false;
            setHistoryExhausted(true);
            return;
          }

          const previousRange = timeScale?.getVisibleLogicalRange();
          loadedTrades = mergeTradeHistory(chartTradesRef.current, olderTrades);
          chartTradesRef.current = loadedTrades;
          setChartTrades(loadedTrades);
          const previousCount = loadedCandles.length;
          loadedCandles = aggregateTradeCandles(
            loadedTrades,
            chartIntervalSeconds(interval),
          );
          const addedCandles = loadedCandles.length - previousCount;
          setCandles(loadedCandles);
          setSeriesData(loadedCandles);
          hasOlderHistory = result.trades.length === 1000;
          setHistoryExhausted(!hasOlderHistory);
          if (previousRange && addedCandles > 0) {
            timeScale?.setVisibleLogicalRange({
              from: previousRange.from + addedCandles,
              to: previousRange.to + addedCandles,
            });
          }
          return;
        }

        const response = await fetch(
          getApiUrl(`/api/v1/market/${market}/klines/${symbol}?interval=${interval}&limit=1000&endTime=${endTime}`),
        );
        if (!response.ok) throw new Error(`Historical kline request failed (${response.status})`);
        const result = (await response.json()) as { candles: Candle[] };
        if (!active) return;

        const olderCandles = result.candles
          .filter((candle) => candle.time < loadedCandles[0].time)
          .sort((a, b) => a.time - b.time);
        if (!olderCandles.length) {
          hasOlderHistory = false;
          setHistoryExhausted(true);
          return;
        }

        const previousRange = timeScale?.getVisibleLogicalRange();
        loadedCandles = [...olderCandles, ...loadedCandles];
        setCandles(loadedCandles);
        setSeriesData(loadedCandles);
        hasOlderHistory = result.candles.length === 1000;
        setHistoryExhausted(!hasOlderHistory);
        if (previousRange) {
          timeScale?.setVisibleLogicalRange({
            from: previousRange.from + olderCandles.length,
            to: previousRange.to + olderCandles.length,
          });
        }
      } finally {
        loadingOlder = false;
        if (active) setHistoryLoading(false);
      }
    };

    const handleVisibleRangeChange = (range: { from: number; to: number } | null) => {
      if (range && range.from < 20) {
        void loadOlderCandles().catch((error: unknown) => {
          if (!active) return;
          console.error("Failed to load older Binance candles", error);
          setHistoryError(error instanceof Error ? error.message : "Unable to load older candles");
        });
      }
    };
    timeScale?.subscribeVisibleLogicalRangeChange(handleVisibleRangeChange);

    const fetchCandles = async () => {
      if (dataSource !== "binance") {
        const token = localStorage.getItem("axen-access-token");
        if (!token) throw new Error("Authenticate to load MT5 broker candles");
        const mt5Interval = ({
          "1s": "M1",
          "5s": "M1",
          "15s": "M1",
          "30s": "M1",
          "1m": "M1",
          "3m": "M3",
          "5m": "M5",
          "15m": "M15",
          "30m": "M30",
          "1h": "H1",
          "4h": "H4",
          "1d": "D1",
        } as Record<string, string>)[interval] ?? "M1";
        const response = await fetch(
          getApiUrl(`/api/v1/mt5/bars?broker_id=${encodeURIComponent(dataSource)}&symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(mt5Interval)}&limit=1000`),
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!response.ok) throw new Error(`MT5 candle request failed (${response.status})`);
        const result = (await response.json()) as { candles: Candle[] };
        if (!active) return;
        loadedCandles = result.candles.sort((a, b) => a.time - b.time);
        hasOlderHistory = false;
      } else if (isSecondInterval) {
        const response = await fetch(
          getApiUrl(`/api/v1/market/${market}/trades/${symbol}?limit=1000`),
        );
        if (!response.ok) {
          throw new Error(`Aggregate-trade request failed (${response.status})`);
        }
        const result = (await response.json()) as { trades: Trade[] };
        if (!active) return;
        loadedTrades = mergeTradeHistory(chartTradesRef.current, result.trades);
        chartTradesRef.current = loadedTrades;
        setChartTrades(loadedTrades);
        lastTradeFeedUpdateRef.current = Date.now();
        loadedCandles = aggregateTradeCandles(
          loadedTrades,
          chartIntervalSeconds(interval),
        );
        hasOlderHistory = result.trades.length === 1000;
      } else {
        const response = await fetch(
          getApiUrl(`/api/v1/market/${market}/klines/${symbol}?interval=${interval}&limit=1000`),
        );
        if (!response.ok) throw new Error(`Kline request failed (${response.status})`);
        const result = (await response.json()) as { candles: Candle[] };
        if (!active) return;
        loadedCandles = result.candles.sort((a, b) => a.time - b.time);
        hasOlderHistory = loadedCandles.length === 1000;
      }
      if (!active) return;
      setCandles(loadedCandles);
      setSeriesData(loadedCandles);
      setHistoryExhausted(!hasOlderHistory);
      if (chartModeRef.current === "footprint") {
        timeScale?.setVisibleLogicalRange({
          from: Math.max(0, loadedCandles.length - 30),
          to: loadedCandles.length + 2,
        });
      } else {
        timeScale?.fitContent();
      }
      setStreamState("live");
    };

    void fetchCandles().catch((error: unknown) => {
      console.error("Failed to load Binance chart data", error);
      setStreamState("data unavailable");
    });
    let socket: WebSocket | null = null;
    if (dataSource === "binance" && !isSecondInterval) {
      const wsProtocol = "wss:";
      const directBase = market === "spot"
        ? "stream.binance.com:9443"
        : "fstream.binance.com";
      socket = new WebSocket(
        `${wsProtocol}//${directBase}/ws/${symbol.toLowerCase()}@kline_${interval}`,
      );
      socket.onopen = () => setStreamState("live");
      socket.onclose = () => {
        if (active) setStreamState("reconnecting");
      };
      socket.onerror = () => {
        if (active) setStreamState("stream error");
      };
      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data) as {
            k?: {
              t: number;
              o: string;
              h: string;
              l: string;
              c: string;
              v: string;
              q: string;
              n: number;
              x: boolean;
            };
          };
          if (!payload.k) return;
          const candle: Candle = {
            time: Math.floor(payload.k.t / 1000),
            open: Number(payload.k.o),
            high: Number(payload.k.h),
            low: Number(payload.k.l),
            close: Number(payload.k.c),
            volume: Number(payload.k.v),
            quote_volume: payload.k.q,
            trade_count: payload.k.n,
            closed: payload.k.x,
          };
          if (!active) return;
          candleSeries.update({
            time: candle.time as UTCTimestamp,
            open: candle.open,
            high: candle.high,
            low: candle.low,
            close: candle.close,
          });
          volumeSeries.update({
            time: candle.time as UTCTimestamp,
            value: candle.volume,
            color: candle.close >= candle.open
              ? "rgba(25,199,132,.48)"
              : "rgba(240,75,104,.48)",
          });
          const nextCandles = [...loadedCandles];
          const lastIndex = nextCandles.length - 1;
          if (nextCandles[lastIndex]?.time === candle.time) nextCandles[lastIndex] = candle;
          else nextCandles.push(candle);
          loadedCandles = nextCandles;
          setCandles(nextCandles);
          candlesRef.current = nextCandles;
        } catch {
          setStreamState("invalid stream data");
        }
      };
    }

    const isCompactViewport = window.matchMedia("(max-width: 650px)").matches;
    let pollInFlight = false;
    const pollingTimer = dataSource === "binance" && !isSecondInterval
      ? window.setInterval(() => {
          if (!active || pollInFlight || document.hidden) return;
          pollInFlight = true;
          void fetch(
            getApiUrl(`/api/v1/market/${market}/klines/${symbol}?interval=${interval}&limit=2`),
          )
            .then((response) => {
              if (!response.ok) throw new Error(`Kline refresh failed (${response.status})`);
              return response.json() as Promise<{ candles: Candle[] }>;
            })
            .then((result) => {
              if (!active || !result.candles.length) return;
              const latest = result.candles[result.candles.length - 1];
              const nextCandles = [...loadedCandles];
              const lastIndex = nextCandles.length - 1;
              const lastLoadedTime = nextCandles[lastIndex]?.time;
              if (typeof lastLoadedTime === "number" && latest.time < lastLoadedTime) return;
              try {
                candleSeries.update({
                  time: latest.time as UTCTimestamp,
                  open: latest.open,
                  high: latest.high,
                  low: latest.low,
                  close: latest.close,
                });
                volumeSeries.update({
                  time: latest.time as UTCTimestamp,
                  value: latest.volume,
                  color: latest.close >= latest.open
                    ? "rgba(25,199,132,.48)"
                    : "rgba(240,75,104,.48)",
                });
              } catch (error) {
                console.warn("Skipped an out-of-order candle update", error);
                return;
              }
              if (nextCandles[lastIndex]?.time === latest.time) {
                nextCandles[lastIndex] = latest;
              } else {
                nextCandles.push(latest);
              }
              loadedCandles = nextCandles;
              setCandles(nextCandles);
              candlesRef.current = nextCandles;
              setStreamState("live");
              setHistoryError("");
            })
            .catch((error: unknown) => {
              if (!active) return;
              console.error("Failed to refresh Binance candles", error);
              setStreamState("reconnecting");
            })
            .finally(() => {
              pollInFlight = false;
            });
        }, isCompactViewport ? 10_000 : 1_000)
      : null;

    return () => {
      active = false;
      if (pollingTimer !== null) window.clearInterval(pollingTimer);
      timeScale?.unsubscribeVisibleLogicalRangeChange(handleVisibleRangeChange);
      socket?.close();
    };
  }, [market, symbol, interval, chartReady, dataSource]);

  useEffect(() => {
    if (dataSource !== "binance" || !volumeBubblesEnabled || interval.endsWith("s")) return;
    let active = true;
    const fetchRecentTrades = async () => {
      const response = await fetch(
        getApiUrl(`/api/v1/market/${market}/trades/${symbol}?limit=1000`),
      );
      if (!response.ok) {
        throw new Error(`Volume-bubble trade request failed (${response.status})`);
      }
      const result = (await response.json()) as { trades: Trade[] };
      if (!active) return;
      const mergedTrades = mergeTradeHistory(chartTradesRef.current, result.trades);
      chartTradesRef.current = mergedTrades;
      setChartTrades(mergedTrades);
    };
    void fetchRecentTrades().catch((error: unknown) => {
      if (!active) return;
      console.error("Failed to load trades for volume bubbles", error);
      setHistoryError(error instanceof Error ? error.message : "Unable to load volume bubbles");
    });
    return () => {
      active = false;
    };
  }, [market, symbol, interval, volumeBubblesEnabled, dataSource]);

  useEffect(() => {
    if (!interval.endsWith("s")) return;
    let active = true;
    let requestInFlight = false;
    const isCompactViewport = window.matchMedia("(max-width: 650px)").matches;
    const pollForTrades = async () => {
      if (
        !active ||
        requestInFlight ||
        Date.now() - lastTradeFeedUpdateRef.current < 2_000
      ) {
        return;
      }
      requestInFlight = true;
      const newestTrade = chartTradesRef.current[chartTradesRef.current.length - 1];
      const tradeCursor = newestTrade ? `&fromId=${newestTrade.id + 1}` : "";
      try {
        const response = await fetch(
          getApiUrl(`/api/v1/market/${market}/trades/${symbol}?limit=1000${tradeCursor}`),
        );
        if (!response.ok) {
          throw new Error(`Live aggregate-trade request failed (${response.status})`);
        }
        const result = (await response.json()) as { trades: Trade[] };
        if (!active) return;
        if (result.trades.length) {
          const mergedTrades = mergeTradeHistory(chartTradesRef.current, result.trades);
          chartTradesRef.current = mergedTrades;
          setChartTrades(mergedTrades);
        }
      } catch (error: unknown) {
        if (!active) return;
        console.error("Failed to refresh second-based chart trades", error);
        setHistoryError(error instanceof Error ? error.message : "Unable to refresh chart trades");
      } finally {
        lastTradeFeedUpdateRef.current = Date.now();
        requestInFlight = false;
      }
    };
    const timer = window.setInterval(() => {
      void pollForTrades();
    }, isCompactViewport ? 5_000 : 1_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [market, symbol, interval, dataSource]);

  useEffect(() => {
    if (dataSource !== "binance") {
      setFlow(null);
      return;
    }
    let active = true;
    setStreamState("connecting");
    const refresh = async () => {
      try {
        const [book, analytics, liquidity] = await Promise.all([
          fetch(getApiUrl(`/api/v1/order-flow/${market}/${symbol}/book?depth=100`)).then((response) => {
            if (!response.ok) throw new Error("Order book refresh failed");
            return response.json();
          }),
          fetch(getApiUrl(`/api/v1/order-flow/${market}/${symbol}/analytics`)).then((response) => {
            if (!response.ok) throw new Error("Trade analytics refresh failed");
            return response.json();
          }),
          fetch(getApiUrl(`/api/v1/order-flow/${market}/${symbol}/liquidity`)).then((response) => {
            if (!response.ok) throw new Error("Liquidity refresh failed");
            return response.json();
          }),
        ]);
        if (!active) return;
        setFlow({
          market,
          symbol,
          book: book as FlowMessage["book"],
          analytics: analytics as unknown as FlowMessage["analytics"],
          liquidity: liquidity as unknown as FlowMessage["liquidity"],
        });
        setStreamState("live");
      } catch (error) {
        if (active) setStreamState(error instanceof Error ? error.message : "Order flow unavailable");
      }
    };
    void refresh();
    const isCompactViewport = window.matchMedia("(max-width: 650px)").matches;
    const timer = window.setInterval(
      () => void refresh(),
      isCompactViewport ? 8_000 : 3_000,
    );
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [market, symbol, dataSource]);

  function applySymbol(event: React.FormEvent) {
    event.preventDefault();
    const value = symbolInput.trim().toUpperCase();
    if (/^[A-Z0-9]{3,20}$/.test(value)) setSymbol(value);
  }

  function toggleIndicator(name: SelectableIndicator) {
    setSelectedIndicators((current) => ({ ...current, [name]: !current[name] }));
  }

  function updateIndicatorSetting(
    name: ConfigurableIndicator,
    value: string,
    minimum = 1,
    maximum = 500,
  ) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    setIndicatorPeriods((current) => ({
      ...current,
      [name]: Math.min(maximum, Math.max(minimum, Math.trunc(parsed))),
    }));
  }

  function toggleVolumeProfileIndicator(name: VolumeProfileIndicator) {
    const enabled = !volumeProfileIndicators[name];
    setVolumeProfileIndicators((current) => ({ ...current, [name]: enabled }));
    if (name === "anchored") {
      if (enabled) {
        setAnchorTime(null);
        setAnchoredSelecting(true);
        setFrvpSelecting(false);
        setFrvpRange((current) => current?.end === null ? null : current);
        setIndicatorsOpen(false);
      } else {
        setAnchorTime(null);
        setAnchoredSelecting(false);
      }
    }
  }

  function toggleProfileLevel(name: keyof ProfileLevelSelection) {
    setProfileLevelSelection((current) => ({ ...current, [name]: !current[name] }));
  }

  function toggleFrvp() {
    if (frvpSelecting || frvpRange) {
      setFrvpRange(null);
      setFrvpSelecting(false);
    } else {
      setFrvpRange(null);
      setFrvpSelecting(true);
      if (anchoredSelecting) {
        setAnchoredSelecting(false);
        setVolumeProfileIndicators((current) => ({ ...current, anchored: false }));
      }
    }
    setIndicatorsOpen(false);
  }

  function handleChartClick(event: React.MouseEvent<HTMLDivElement>) {
    if ((!frvpSelecting && !anchoredSelecting) || !candles.length) return;
    if (
      event.target instanceof Element &&
      event.target.closest(".frvp-remove-button, .anchored-remove-button")
    ) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const clickedTime = chartRef.current
      ?.timeScale()
      .coordinateToTime(event.clientX - bounds.left);
    if (typeof clickedTime !== "number") return;

    const selectedTime = candles.reduce((closest, candle) =>
      Math.abs(candle.time - clickedTime) < Math.abs(closest - clickedTime)
        ? candle.time
        : closest,
    candles[0].time);

    if (anchoredSelecting) {
      setAnchorTime(selectedTime);
      setAnchoredSelecting(false);
      return;
    }

    if (!frvpRange || frvpRange.end !== null) {
      setFrvpRange({ start: selectedTime, end: null });
      return;
    }
    setFrvpRange({ ...frvpRange, end: selectedTime });
    setFrvpSelecting(false);
  }

  function updateIndicatorPeriod(type: MovingAverageType, value: string) {
    const period = Number(value);
    if (!Number.isFinite(period)) return;
    setIndicatorPeriods((current) => ({
      ...current,
      [type]: Math.min(500, Math.max(1, Math.trunc(period))),
    }));
  }

  function toggleIndicatorsMenu() {
    if (indicatorsOpen) {
      setIndicatorsOpen(false);
      return;
    }
    const bounds = indicatorButtonRef.current?.getBoundingClientRect();
    if (bounds) {
      const menuHeight = Math.min(470, window.innerHeight * 0.72);
      setIndicatorMenuPosition({
        top: Math.min(bounds.bottom + 6, window.innerHeight - menuHeight - 8),
        left: Math.max(8, Math.min(bounds.right - 258, window.innerWidth - 266)),
      });
    }
    setIndicatorsOpen(true);
  }

  function startFloatingProfileDrag(event: React.PointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("button")) return;
    floatingProfileDragRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      left: floatingProfilePosition.left,
      top: floatingProfilePosition.top,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveFloatingProfileDrag(event: React.PointerEvent<HTMLDivElement>) {
    const drag = floatingProfileDragRef.current;
    if (!drag) return;
    const host = chartHostRef.current;
    if (!host) return;
    const bounds = host.getBoundingClientRect();
    const width = floatingProfileCollapsed ? 150 : 300;
    const height = floatingProfileCollapsed ? 38 : Math.min(620, bounds.height * 0.72);
    setFloatingProfilePosition({
      left: Math.max(4, Math.min(bounds.width - width - 4, drag.left + event.clientX - drag.pointerX)),
      top: Math.max(4, Math.min(bounds.height - height - 4, drag.top + event.clientY - drag.pointerY)),
    });
  }

  function stopFloatingProfileDrag(event: React.PointerEvent<HTMLDivElement>) {
    floatingProfileDragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  const latestCandle = candles[candles.length - 1];
  const chartRangeChange = latestCandle && candles.length > 1 && candles[0].close !== 0
    ? ((latestCandle.close - candles[0].close) / candles[0].close) * 100
    : null;

  return (
    <main className="live-terminal">
      <header className="terminal-topbar">
        <div className="terminal-brand"><b>AXEN</b><span>ORDER FLOW PRO</span></div>
        <div className="terminal-market">
          <strong>{symbol}</strong>
          <span>{dataSource === "binance"
            ? (market === "spot" ? "BINANCE SPOT" : "BINANCE USD-M")
            : `${dataSource === "vantage" ? "VANTAGE" : "EXNESS"} MT5 CFD`}</span>
          <i className={streamState === "live" ? "live-dot" : "idle-dot"} />
          <small>{streamState}</small>
        </div>
        <div className="terminal-actions">
          <span className="execution-mode">PUBLIC DATA · EXECUTION OFF</span>
          <button type="button" aria-label="Settings">⚙</button>
        </div>
      </header>

      <section className="mobile-market-summary" aria-label="Selected market">
        <div className="mobile-pair-row">
          <label className="mobile-pair-picker">
            <select
              aria-label="Select trading pair"
              value={symbol}
              onChange={(event) => {
                setSymbol(event.target.value);
                setSymbolInput(event.target.value);
              }}
            >
              {(symbolsByMarket[market].includes(symbol) ? symbolsByMarket[market] : [symbol, ...symbolsByMarket[market]])
                .map((item) => <option key={item} value={item}>{item.replace(/USDT$/, "/USDT")}</option>)}
            </select>
            <span aria-hidden="true">⌄</span>
          </label>
          <div className="mobile-market-status">
            <span>{dataSource === "binance" ? "BINANCE" : dataSource.toUpperCase()}</span>
            <i className={streamState === "live" ? "live-dot" : "idle-dot"} />
          </div>
        </div>
        <div className="mobile-price-row">
          <div>
            <strong>{latestCandle ? number(latestCandle.close, 4) : "--"}</strong>
            <span>Last price · USDT</span>
          </div>
          <div className={chartRangeChange === null ? "" : chartRangeChange >= 0 ? "up" : "down"}>
            <strong>{chartRangeChange === null ? "--" : `${chartRangeChange >= 0 ? "+" : ""}${chartRangeChange.toFixed(2)}%`}</strong>
            <span>Loaded chart range</span>
          </div>
        </div>
        <div className="mobile-market-stats">
          <span>{market === "spot" ? "Spot" : "USD-M Futures"}</span>
          <span>Spread <b>{spread === null ? "--" : number(spread, 4)}</b></span>
          <span>{streamState === "live" ? "● Live" : "○ Connecting"}</span>
        </div>
      </section>
      <nav className="mobile-market-switch" aria-label="Market type">
        <button
          className={market === "spot" ? "active" : ""}
          onClick={() => {
            setMarket("spot");
            if (!symbolsByMarket.spot.includes(symbol)) {
              setSymbol("BTCUSDT");
              setSymbolInput("BTCUSDT");
            }
          }}
          type="button"
        >
          Spot
        </button>
        <button
          className={market === "futures" ? "active" : ""}
          onClick={() => {
            setMarket("futures");
            if (!symbolsByMarket.futures.includes(symbol)) {
              setSymbol("BTCUSDT");
              setSymbolInput("BTCUSDT");
            }
          }}
          type="button"
        >
          USD-M Futures
        </button>
      </nav>

      <div className="terminal-toolbar">
        <select
          className="symbol-watchlist"
          aria-label="Chart data source"
          value={dataSource}
          onChange={(event) => setDataSource(event.target.value as "binance" | "vantage" | "exness")}
        >
          <option value="binance">Binance</option>
          <option value="vantage">Vantage MT5</option>
          <option value="exness">Exness MT5</option>
        </select>
        <div className="exchange-tabs">
          <button
            className={market === "spot" ? "active" : ""}
            onClick={() => {
              setMarket("spot");
              if (!symbolsByMarket.spot.includes(symbol)) {
                setSymbol("BTCUSDT");
                setSymbolInput("BTCUSDT");
              }
            }}
            type="button"
          >
            Spot
          </button>
          <button
            className={market === "futures" ? "active" : ""}
            onClick={() => {
              setMarket("futures");
              if (!symbolsByMarket.futures.includes(symbol)) {
                setSymbol("BTCUSDT");
                setSymbolInput("BTCUSDT");
              }
            }}
            type="button"
          >
            USD-M Futures
          </button>
        </div>
        <form className="symbol-form" onSubmit={applySymbol}>
          <input value={symbolInput} onChange={(event) => setSymbolInput(event.target.value)} aria-label="Trading symbol" />
          <button type="submit">LOAD</button>
        </form>
        <select
          className="symbol-watchlist"
          aria-label={`${market === "spot" ? "Spot" : "Futures"} symbol watchlist`}
          value={symbol}
          onChange={(event) => {
            const value = event.target.value;
            setSymbol(value);
            setSymbolInput(value);
          }}
        >
          {symbolsByMarket[market].map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
        <div className="interval-tabs" aria-label="Chart interval">
          {intervals.map((item) => (
            <button className={interval === item ? "active" : ""} key={item} onClick={() => setInterval(item)} type="button">{item}</button>
          ))}
        </div>
        <div className="chart-options">
          <label><input type="checkbox" checked={heatmapEnabled} onChange={(event) => setHeatmapEnabled(event.target.checked)} /> Liquidity</label>
          <div className="chart-mode-toggle" role="group" aria-label="Chart type">
            <button
              className={chartMode === "footprint" ? "active" : ""}
              onClick={() => setChartMode("footprint")}
              type="button"
            >
              Footprint
            </button>
            <button
              className={chartMode === "candles" ? "active" : ""}
              onClick={() => setChartMode("candles")}
              type="button"
            >
              Candles
            </button>
          </div>
          <div className="indicator-control">
            <button
              ref={indicatorButtonRef}
              className={indicatorsOpen ? "active" : ""}
              type="button"
              aria-expanded={indicatorsOpen}
              onClick={toggleIndicatorsMenu}
            >
              Indicators
              {Object.values(selectedIndicators).some(Boolean) ||
              Object.values(volumeProfileIndicators).some(Boolean) ||
              volumeBubblesEnabled ||
              frvpRange ||
              profileLevelSelection.developingPoc ||
              profileLevelSelection.nakedPoc
                ? " •"
                : ""}
            </button>
            {indicatorsOpen && (
              <div
                className="indicator-menu"
                aria-label="Chart indicators"
                style={indicatorMenuPosition}
              >
                <div className="indicator-menu-heading">
                  <strong>Chart indicators</strong>
                  <button type="button" onClick={() => setIndicatorsOpen(false)} aria-label="Close indicators">
                    ×
                  </button>
                </div>
                <label className="indicator-menu-row">
                  <input
                    type="checkbox"
                    checked={selectedIndicators.VWAP}
                    onChange={() => toggleIndicator("VWAP")}
                  />
                  <span><b>VWAP</b><small>UTC session · candle volume</small></span>
                </label>
                <label className="indicator-menu-row">
                  <input
                    type="checkbox"
                    checked={selectedIndicators.RSI}
                    onChange={() => toggleIndicator("RSI")}
                  />
                  <span><b>RSI</b><small>Wilder · separate panel · OHLC</small></span>
                  <input
                    className="indicator-period"
                    type="number"
                    min="1"
                    max="500"
                    aria-label="RSI period"
                    value={indicatorPeriods.RSI}
                    onChange={(event) => updateIndicatorSetting("RSI", event.target.value)}
                  />
                </label>
                <label className="indicator-menu-row">
                  <input
                    type="checkbox"
                    checked={selectedIndicators.SUPERTREND}
                    onChange={() => toggleIndicator("SUPERTREND")}
                  />
                  <span><b>Supertrend</b><small>ATR trailing trend · OHLC</small></span>
                  <input
                    className="indicator-period"
                    type="number"
                    min="1"
                    max="500"
                    aria-label="Supertrend ATR period"
                    value={indicatorPeriods.SUPERTREND}
                    onChange={(event) => updateIndicatorSetting("SUPERTREND", event.target.value)}
                  />
                </label>
                <label className="indicator-menu-row indicator-setting-row">
                  <span aria-hidden="true" />
                  <span>ATR multiplier</span>
                  <input
                    className="indicator-period"
                    type="number"
                    min="0.1"
                    max="20"
                    step="0.1"
                    aria-label="Supertrend ATR multiplier"
                    value={supertrendMultiplier}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value) && value >= 0.1 && value <= 20) {
                        setSupertrendMultiplier(value);
                      }
                    }}
                  />
                </label>
                <label className="indicator-menu-row">
                  <input
                    type="checkbox"
                    checked={selectedIndicators.BB}
                    onChange={() => toggleIndicator("BB")}
                  />
                  <span><b>Bollinger Bands</b><small>SMA ± standard deviation · OHLC</small></span>
                  <input
                    className="indicator-period"
                    type="number"
                    min="1"
                    max="500"
                    aria-label="Bollinger Bands period"
                    value={indicatorPeriods.BB}
                    onChange={(event) => updateIndicatorSetting("BB", event.target.value)}
                  />
                </label>
                <label className="indicator-menu-row indicator-setting-row">
                  <span aria-hidden="true" />
                  <span>Standard deviations</span>
                  <input
                    className="indicator-period"
                    type="number"
                    min="0.1"
                    max="10"
                    step="0.1"
                    aria-label="Bollinger Bands standard deviations"
                    value={bollingerDeviation}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value) && value >= 0.1 && value <= 10) {
                        setBollingerDeviation(value);
                      }
                    }}
                  />
                </label>
                <label className="indicator-menu-row">
                  <input
                    type="checkbox"
                    checked={selectedIndicators.ORB}
                    onChange={() => toggleIndicator("ORB")}
                  />
                  <span><b>Opening Range</b><small>UTC daily open · confirmed after window</small></span>
                  <input
                    className="indicator-period"
                    type="number"
                    min="1"
                    max="1440"
                    aria-label="Opening range duration in minutes"
                    value={openingRangeMinutes}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isInteger(value) && value >= 1 && value <= 1440) {
                        setOpeningRangeMinutes(value);
                      }
                    }}
                  />
                </label>
                <small className="indicator-help">
                  ORB uses the first N minutes of each UTC day, based on loaded OHLC candles.
                  Broker-specific session times and DST are not applied.
                </small>
                {movingAverageTypes.map((type) => (
                  <label className="indicator-menu-row" key={type}>
                    <input
                      type="checkbox"
                      checked={selectedIndicators[type]}
                      onChange={() => toggleIndicator(type)}
                    />
                    <span><b>{type}</b><small>Moving average</small></span>
                    <input
                      className="indicator-period"
                      type="number"
                      min="1"
                      max="500"
                      aria-label={`${type} period`}
                      value={indicatorPeriods[type]}
                      onChange={(event) => updateIndicatorPeriod(type, event.target.value)}
                    />
                  </label>
                ))}
                <div className="indicator-menu-divider" />
                <label className="indicator-menu-row profile-indicator-row">
                  <input
                    type="checkbox"
                    checked={volumeBubblesEnabled}
                    onChange={(event) => setVolumeBubblesEnabled(event.target.checked)}
                  />
                  <span>
                    <b>Volume bubbles</b>
                    <small>Trade side and notional size · recent 500 prints</small>
                  </span>
                </label>
                <div className="indicator-menu-divider" />
                <strong className="indicator-menu-section-label">Volume profiles</strong>
                {profileIndicatorOptions.map(([name, label, description]) => (
                  <label className="indicator-menu-row profile-indicator-row" key={name}>
                    <input
                      type="checkbox"
                      checked={volumeProfileIndicators[name]}
                      onChange={() => toggleVolumeProfileIndicator(name)}
                    />
                    <span><b>{label} Volume Profile</b><small>{description}</small></span>
                  </label>
                ))}
                <button className="frvp-action" type="button" onClick={toggleFrvp}>
                  {frvpSelecting
                    ? "Cancel FRVP"
                    : frvpRange
                      ? "Remove FRVP"
                      : "Add Fixed Range Volume Profile"}
                </button>
                <strong className="indicator-menu-section-label">Profile levels</strong>
                {profileLevelOptions.map(([name, label, description]) => (
                  <label className="indicator-menu-row profile-indicator-row" key={name}>
                    <input
                      type="checkbox"
                      checked={profileLevelSelection[name]}
                      onChange={() => toggleProfileLevel(name)}
                    />
                    <span><b>{label}</b><small>{description}</small></span>
                  </label>
                ))}
                <small className="indicator-help">
                  {anchoredSelecting
                    ? "Click a chart candle to set the anchored profile"
                    : frvpSelecting
                    ? frvpRange
                      ? "Click the ending candle"
                      : "Click the starting candle, then the ending candle"
                    : "Select one or more profile ranges and levels to overlay"}
                </small>
              </div>
            )}
          </div>
        </div>
      </div>

      {chartMode === "footprint" && (
        <div className="footprint-toolbar" aria-label="Footprint controls">
          <div className="footprint-mode-toggle" role="group" aria-label="Footprint calculation mode">
            {([
              ["bid-ask", "Bid×Ask"],
              ["delta", "Delta"],
              ["volume", "Volume"],
              ["pro", "Pro"],
            ] as Array<[FootprintDisplayMode, string]>).map(([mode, label]) => (
              <button
                aria-pressed={footprintMode === mode}
                className={footprintMode === mode ? "active" : ""}
                key={mode}
                onClick={() => setFootprintMode(mode)}
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
          <label className="footprint-option">
            <input type="checkbox" checked={showPoc} onChange={(event) => setShowPoc(event.target.checked)} />
            POC
          </label>
          <label className="footprint-option" title="Diagonal and stacked imbalance highlights in Pro mode">
            <input type="checkbox" checked={showImbalance} onChange={(event) => setShowImbalance(event.target.checked)} />
            Imbalance
          </label>
          <label className="footprint-config footprint-imbalance-mode" title="Compare imbalance at the same or adjacent price levels">
            <span>Compare</span>
            <select
              aria-label="Imbalance comparison mode"
              value={imbalanceMode}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "diagonal" || value === "horizontal" || value === "both") {
                  setImbalanceMode(value);
                }
              }}
            >
              <option value="diagonal">Diagonal</option>
              <option value="horizontal">Horizontal</option>
              <option value="both">Both</option>
            </select>
          </label>
          <label className="footprint-option">
            <input type="checkbox" checked={showDeltaPanel} onChange={(event) => setShowDeltaPanel(event.target.checked)} />
            CVD
          </label>
          <label className="footprint-option" title="Candidate: dominant aggressive volume with price closing against that side">
            <input type="checkbox" checked={showAbsorption} onChange={(event) => setShowAbsorption(event.target.checked)} />
            Absorption
          </label>
          <label className="footprint-option" title="Candidate: weak aggressive volume at the bar's high or low">
            <input type="checkbox" checked={showExhaustion} onChange={(event) => setShowExhaustion(event.target.checked)} />
            Exhaustion
          </label>
          <label className="footprint-option" title="Candidate: both buy and sell volume traded at the bar's high or low">
            <input type="checkbox" checked={showUnfinishedAuction} onChange={(event) => setShowUnfinishedAuction(event.target.checked)} />
            Auction
          </label>
          <label className="footprint-config" title="Diagonal imbalance ratio">
            <span>×</span>
            <select
              aria-label="Imbalance ratio"
              value={imbalanceRatio}
              onChange={(event) => setImbalanceRatio(Number(event.target.value))}
            >
              {[2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}×</option>)}
            </select>
          </label>
          <label className="footprint-config" title="Minimum volume for imbalance">
            <span>Min</span>
            <input
              aria-label="Minimum imbalance volume"
              type="number"
              min="0"
              step="0.001"
              value={minImbalanceVolume}
              onChange={(event) => setMinImbalanceVolume(Math.max(0, Number(event.target.value) || 0))}
            />
          </label>
          <label className="footprint-config" title="Consecutive levels to mark as stacked">
            <span>Stack</span>
            <select
              aria-label="Minimum stacked levels"
              value={minStackedLevels}
              onChange={(event) => setMinStackedLevels(Number(event.target.value))}
            >
              {[2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        </div>
      )}

      <nav className="mobile-terminal-tabs" aria-label="Trading panels">
        {([
          { panel: "chart", label: "Chart" },
          { panel: "book", label: "Order Book" },
          { panel: "trades", label: "Trades" },
        ] as const).map((item) => (
          <button
            aria-pressed={mobilePanel === item.panel}
            className={mobilePanel === item.panel ? "active" : ""}
            key={item.panel}
            onClick={() => setMobilePanel(item.panel)}
            type="button"
          >
            {item.label}
          </button>
        ))}
      </nav>
      <section className={`terminal-grid mobile-panel-${mobilePanel}`}>
        <section className="terminal-chart-column">
          <div className="chart-symbol-strip">
            <strong>{symbol}</strong>
            <span>{interval} · {dataSource === "binance"
              ? `Binance public ${interval.endsWith("s") ? "trades" : "kline"}`
              : `${dataSource === "vantage" ? "Vantage" : "Exness"} MT5 broker ticks/candles`}</span>
            <span className={flow?.book.synced ? "depth-valid" : "depth-pending"}>
              {flow?.book.synced ? "DEPTH SYNCED" : "DEPTH SYNCING"}
            </span>
            <span className="chart-current-price">{candles.length ? number(candles[candles.length - 1].close, 4) : "--"}</span>
          </div>
          <div
            className={`terminal-chart-host${frvpSelecting || anchoredSelecting ? " frvp-selecting" : ""}`}
            ref={chartHostRef}
            onClickCapture={handleChartClick}
          >
            <aside
              className={`floating-volume-profile${floatingProfileCollapsed ? " collapsed" : ""}`}
              style={{ left: floatingProfilePosition.left, top: floatingProfilePosition.top }}
              onPointerDown={startFloatingProfileDrag}
              onPointerMove={moveFloatingProfileDrag}
              onPointerUp={stopFloatingProfileDrag}
              onPointerCancel={stopFloatingProfileDrag}
            >
              <div className="floating-profile-header">
                <div>
                  <span>VOLUME PROFILE</span>
                  <small>{terminalProfileStatus}</small>
                </div>
                <button
                  type="button"
                  aria-label={floatingProfileCollapsed ? "Expand volume profile" : "Collapse volume profile"}
                  onClick={(event) => {
                    event.stopPropagation();
                    setFloatingProfileCollapsed((current) => !current);
                  }}
                >
                  {floatingProfileCollapsed ? "+" : "−"}
                </button>
              </div>
              {!floatingProfileCollapsed && (
                <>
                  <div className="floating-profile-metrics">
                    {terminalProfileMetrics?.poc && (
                      <span><i className="metric-poc" />POC {number(terminalProfileMetrics.poc.price, profilePriceDigits(terminalProfileMetrics.poc.price))}</span>
                    )}
                    {terminalProfileMetrics?.vah && (
                      <span><i className="metric-vah" />VAH {number(terminalProfileMetrics.vah.price, profilePriceDigits(terminalProfileMetrics.vah.price))}</span>
                    )}
                    {terminalProfileMetrics?.val && (
                      <span><i className="metric-val" />VAL {number(terminalProfileMetrics.val.price, profilePriceDigits(terminalProfileMetrics.val.price))}</span>
                    )}
                  </div>
                  <div className="floating-profile-ladder">
                    {[...terminalProfileDisplayLevels].reverse().map((level) => {
                      const buyRatio = level.volume ? level.buy / level.volume : 0;
                      const poc = terminalProfileMetrics?.poc.price === level.price;
                      return (
                        <div className={`floating-profile-row${poc ? " poc" : ""}`} key={level.price}>
                          <span>{number(level.price, profilePriceDigits(level.price))}</span>
                          <div className="floating-profile-bar" aria-label={`${number(level.volume, 2)} volume`}>
                            <i
                              className="sell"
                              style={{ width: `${Math.max(2, (1 - buyRatio) * (level.volume / terminalProfileMaxVolume) * 100)}%` }}
                            />
                            <i
                              className="buy"
                              style={{ width: `${Math.max(2, buyRatio * (level.volume / terminalProfileMaxVolume) * 100)}%` }}
                            />
                          </div>
                          <b>{number(level.volume, 2)}</b>
                        </div>
                      );
                    })}
                    {!terminalProfileLevels.length && (
                      <div className="floating-profile-empty">Waiting for profile data</div>
                    )}
                  </div>
                </>
              )}
            </aside>
            {chartMode === "footprint" ? (
              <FootprintOverlay
                container={chartHost}
                chart={chartRef.current}
                series={candleSeriesRef.current}
                candles={candles}
                bars={footprintBars}
                enabled={candles.length > 0}
                mode={footprintMode}
                showPoc={showPoc}
                showImbalance={showImbalance}
                showAbsorption={showAbsorption}
                showExhaustion={showExhaustion}
                showUnfinishedAuction={showUnfinishedAuction}
                imbalanceRatio={imbalanceRatio}
                imbalanceMode={imbalanceMode}
                minImbalanceVolume={minImbalanceVolume}
                minStackedLevels={minStackedLevels}
              />
            ) : (
              <LiquidityOverlay
                container={chartHost}
                chart={chartRef.current}
                series={candleSeriesRef.current}
                frames={flow?.liquidity.history ?? []}
                enabled={heatmapEnabled}
                interval={interval}
              />
            )}
            <VolumeBubbleOverlay
              container={chartHost}
              chart={chartRef.current}
              series={candleSeriesRef.current}
              trades={chartTrades.slice(-500)}
              interval={interval}
              enabled={volumeBubblesEnabled && candles.length > 0}
            />
            {volumeBubblesEnabled && (
              <div className="volume-bubble-legend" aria-label="Volume bubble legend">
                <span className="buy-text">● Buy</span>
                <span className="ask-text">● Sell</span>
                <span>Size = quote volume</span>
              </div>
            )}
            <VolumeProfileOverlay
              container={chartHost}
              chart={chartRef.current}
              series={candleSeriesRef.current}
              profiles={volumeProfileViews}
              levels={profileLevelSelection}
              developingPoc={developingPoc}
              nakedPocs={nakedPocs}
              frvpRange={frvpRange}
              anchorSelecting={anchoredSelecting}
              anchorTime={anchorTime}
            />
            <OpeningRangeOverlay
              container={chartHost}
              chart={chartRef.current}
              series={candleSeriesRef.current}
              candles={candles}
              rangeMinutes={openingRangeMinutes}
              enabled={selectedIndicators.ORB && candles.length > 0}
            />
            {frvpRange && (
              <button
                className="frvp-remove-button"
                type="button"
                aria-label="Remove FRVP from chart"
                title="Remove fixed range volume profile"
                onClick={toggleFrvp}
              >
                {frvpSelecting ? "Cancel FRVP ×" : "FRVP ×"}
              </button>
            )}
            {volumeProfileIndicators.anchored && anchorTime !== null && (
              <button
                className="anchored-remove-button"
                type="button"
                aria-label="Remove anchored volume profile"
                title="Remove anchored volume profile"
                onClick={() => {
                  setVolumeProfileIndicators((current) => ({ ...current, anchored: false }));
                  setAnchorTime(null);
                }}
              >
                AVP ×
              </button>
            )}
            {!candles.length && <div className="chart-loading">{streamState === "data unavailable" ? "Market data unavailable" : "Loading live chart..."}</div>}
          </div>
          {selectedIndicators.RSI && (
            <RSIIndicatorPanel
              chart={chartRef.current}
              candles={candles}
              period={indicatorPeriods.RSI}
            />
          )}
          {chartMode === "footprint" && <FootprintTotals bars={footprintBars} />}
          {chartMode === "footprint" && showDeltaPanel && (
            <FootprintDeltaPanel bars={footprintBars} />
          )}
          <div className="chart-statusbar">
            <span>O {candles.length ? number(candles[candles.length - 1].open, 4) : "--"}</span>
            <span>H {candles.length ? number(candles[candles.length - 1].high, 4) : "--"}</span>
            <span>L {candles.length ? number(candles[candles.length - 1].low, 4) : "--"}</span>
            <span>C {candles.length ? number(candles[candles.length - 1].close, 4) : "--"}</span>
            <span>VOL {candles.length ? number(candles[candles.length - 1].volume, 3) : "--"}</span>
            <span
              className="chart-history-status"
              title={historyError || "Scroll or drag to the chart's left edge to load older candles"}
              aria-live="polite"
            >
              {historyLoading
                ? "LOADING OLDER..."
                : historyError
                  ? "HISTORY ERROR"
                  : historyExhausted
                    ? `EARLIEST · ${candles.length}`
                    : `HISTORY ${candles.length} · SCROLL LEFT`}
            </span>
          </div>
        </section>

        <aside className="terminal-right">
          <section className="terminal-book">
            <div className="terminal-panel-heading">
              <span>ORDER BOOK</span>
              <small>{flow?.book.synced ? "LIVE" : "SYNCING"}</small>
            </div>
            <div className="book-head"><span>PRICE</span><span>SIZE</span><span>TOTAL</span></div>
            <div className="book-asks">
              {(flow?.book.asks ?? []).slice(0, 16).reverse().map(([price, quantity]) => (
                <div className="terminal-book-row ask" key={`ask-${price}`}>
                  <i style={{ width: `${Math.min(100, Number(quantity) * 15)}%` }} />
                  <span>{number(price, 2)}</span><span>{number(quantity, 4)}</span><span>{number(Number(price) * Number(quantity), 1)}</span>
                </div>
              ))}
            </div>
            <div className="book-mid">
              <strong>{candles.length ? number(candles[candles.length - 1].close, 4) : "--"}</strong>
              <small>{spread === null ? "Spread --" : `Spread ${number(spread, 4)}`}</small>
            </div>
            <div className="book-bids">
              {(flow?.book.bids ?? []).slice(0, 16).map(([price, quantity]) => (
                <div className="terminal-book-row bid" key={`bid-${price}`}>
                  <i style={{ width: `${Math.min(100, Number(quantity) * 15)}%` }} />
                  <span>{number(price, 2)}</span><span>{number(quantity, 4)}</span><span>{number(Number(price) * Number(quantity), 1)}</span>
                </div>
              ))}
            </div>
            <div className="book-imbalance">
              <span>BUY {number(Math.max(0, flow?.book.imbalance ?? 0) * 100, 1)}%</span>
              <i><b style={{ width: `${Math.max(0, Math.min(100, 50 + (flow?.book.imbalance ?? 0) * 50))}%` }} /></i>
              <span>SELL {number(Math.max(0, -(flow?.book.imbalance ?? 0)) * 100, 1)}%</span>
            </div>
          </section>
          <section className="terminal-trades">
            <div className="terminal-panel-heading">
              <span>RECENT TRADES</span>
              <small>LIVE</small>
            </div>
            <div className="trades-head"><span>TIME</span><span>PRICE</span><span>SIZE</span></div>
            <div className="trades-scroll">
              {(flow?.analytics.recent_trades ?? []).slice(-40).reverse().map((trade, index) => (
                <div className="terminal-trade-row" key={`${trade.timestamp}-${index}`}>
                  <span>{new Date(trade.timestamp).toLocaleTimeString()}</span>
                  <b className={trade.buyer_aggressor ? "bid-text" : "ask-text"}>{number(trade.price, 2)}</b>
                  <span>{number(trade.quantity, 5)}</span>
                </div>
              ))}
            </div>
          </section>
        </aside>
      </section>
      {dataSource === "binance" && (
        <section className="mobile-trade-actions" aria-label="Paper trading shortcuts">
          <p>Paper trading only · No live orders</p>
          <div>
            <button type="button" className="paper-buy" onClick={() => onPaperTrade({ market, symbol, side: "BUY" })}>
              Buy
            </button>
            <button type="button" className="paper-sell" onClick={() => onPaperTrade({ market, symbol, side: "SELL" })}>
              Sell
            </button>
          </div>
        </section>
      )}
      <footer className="terminal-footer">
        <span className="terminal-live-indicator">● {streamState}</span>
        <span>CVD {flow?.analytics.cvd ?? "--"}</span>
        <span>VWAP {flow ? number(flow.analytics.vwap, 4) : "--"}</span>
        <span>Open public market data · no orders enabled</span>
      </footer>
    </main>
  );
}
