import { useEffect, useRef } from "react";
import type { PointerEvent } from "react";
import { CanvasChartEngine } from "./ChartEngine";
import { createPriceScale, createTimeScale, getVisiblePriceRange } from "./scales";
import type { ChartFrame, OhlcBar, VisibleRange } from "./types";
import {
  createDrawingId,
  type DrawingObject,
  type DrawingPoint,
  type DrawingTool,
} from "./drawings";

type DepthLevel = readonly [string, string];
type Crosshair = { x: number; y: number } | null;
type SwingPoints = { highs: number[]; lows: number[] };

type RenderState = {
  bids: readonly DepthLevel[];
  asks: readonly DepthLevel[];
  depthEnabled: boolean;
  depthSynced: boolean;
  swings: SwingPoints;
  crosshair: Crosshair;
  compact: boolean;
  interval: string;
  drawings: readonly DrawingObject[];
};

type CandlestickChartProps = {
  bars: readonly OhlcBar[];
  bids?: readonly DepthLevel[];
  asks?: readonly DepthLevel[];
  depthEnabled?: boolean;
  depthSynced?: boolean;
  swings?: SwingPoints;
  compact?: boolean;
  interval?: string;
  activeDrawingTool?: DrawingTool;
  drawings?: readonly DrawingObject[];
  onDrawingsChange?: (drawings: readonly DrawingObject[]) => void;
};

const plotInsets = { left: 10, top: 14, right: 48, bottom: 23 };

function formatPrice(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

function formatTime(seconds: number, interval: string): string {
  const date = new Date(seconds * 1000);
  return interval.endsWith("d")
    ? date.toLocaleDateString(undefined, { month: "short", day: "numeric" })
    : date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function drawCandlesticks(
  context: CanvasRenderingContext2D,
  frame: ChartFrame,
  state: RenderState,
  interval: string,
): void {
  const { width, height, visibleBars, visibleRange } = frame;
  context.fillStyle = "#061326";
  context.fillRect(0, 0, width, height);
  if (!visibleBars.length || !frame.priceRange) {
    context.fillStyle = "#8294aa";
    context.font = "12px sans-serif";
    context.fillText("Waiting for live candles", 16, 26);
    return;
  }

  const chartRect = {
    x: plotInsets.left,
    y: plotInsets.top,
    width: Math.max(1, width - plotInsets.left - plotInsets.right),
    height: Math.max(1, height - plotInsets.top - plotInsets.bottom),
  };
  const volumeHeight = state.compact ? 0 : Math.max(14, chartRect.height * 0.17);
  const priceRect = {
    ...chartRect,
    height: Math.max(1, chartRect.height - volumeHeight),
  };
  const timeScale = createTimeScale(visibleRange, chartRect);
  const priceScale = createPriceScale(frame.priceRange, priceRect);
  if (!timeScale || !priceScale) return;

  for (let line = 0; line <= 4; line += 1) {
    const y = priceRect.y + (priceRect.height * line) / 4;
    const price = frame.priceRange.max -
      ((frame.priceRange.max - frame.priceRange.min) * line) / 4;
    context.strokeStyle = "rgba(70, 111, 157, .2)";
    context.beginPath();
    context.moveTo(chartRect.x, y);
    context.lineTo(chartRect.x + chartRect.width, y);
    context.stroke();
    context.fillStyle = "#72849a";
    context.font = "8px Consolas, monospace";
    context.fillText(formatPrice(price), chartRect.x + chartRect.width + 4, y + 3);
  }

  if (state.depthEnabled && state.depthSynced) {
    const depth = [...state.bids, ...state.asks];
    const maxQuantity = Math.max(...depth.map(([, quantity]) => Number(quantity)), 1);
    const depthStart = chartRect.x + chartRect.width * 0.68;
    depth.forEach(([priceText, quantityText], index) => {
      const price = Number(priceText);
      const quantity = Number(quantityText);
      if (!Number.isFinite(price) || !Number.isFinite(quantity) || quantity <= 0) return;
      const y = priceScale.priceToY(price);
      if (y < priceRect.y || y > priceRect.y + priceRect.height) return;
      const intensity = Math.log1p(quantity) / Math.log1p(maxQuantity);
      context.strokeStyle = index < state.bids.length
        ? `rgba(0, 214, 235, ${0.16 + intensity * 0.55})`
        : `rgba(255, 60, 137, ${0.16 + intensity * 0.55})`;
      context.lineWidth = 2 + intensity * 7;
      context.beginPath();
      context.moveTo(depthStart, y);
      context.lineTo(chartRect.x + chartRect.width, y);
      context.stroke();
    });
    context.lineWidth = 1;
  } else if (state.depthEnabled) {
    context.fillStyle = "#8b9bb1";
    context.font = "9px sans-serif";
    context.fillText("Depth not synchronized", chartRect.x + 8, chartRect.y + 16);
  }

  const candleWidth = Math.max(
    1,
    Math.min(9, chartRect.width / Math.max(visibleRange.to - visibleRange.from, 1) * 0.68),
  );
  const maximumVolume = Math.max(
    1,
    ...visibleBars.map(({ bar }) => bar.volume ?? 0),
  );
  const volumeTop = priceRect.y + priceRect.height;
  const volumeAvailableHeight = chartRect.height - priceRect.height;
  const highSwings = new Set(state.swings.highs);
  const lowSwings = new Set(state.swings.lows);

  visibleBars.forEach(({ index, bar }) => {
    const x = timeScale.timeToX(index + 0.5);
    const openY = priceScale.priceToY(bar.open);
    const closeY = priceScale.priceToY(bar.close);
    const highY = priceScale.priceToY(bar.high);
    const lowY = priceScale.priceToY(bar.low);
    const rising = bar.close >= bar.open;
    const color = rising ? "#22ddb2" : "#ff547b";
    context.strokeStyle = color;
    context.fillStyle = rising
      ? "rgba(34, 221, 178, .78)"
      : "rgba(255, 84, 123, .78)";
    context.beginPath();
    context.moveTo(x, highY);
    context.lineTo(x, lowY);
    context.stroke();
    context.fillRect(
      x - candleWidth / 2,
      Math.min(openY, closeY),
      candleWidth,
      Math.max(Math.abs(closeY - openY), 1.5),
    );

    if (volumeAvailableHeight > 0) {
      const barVolume = bar.volume ?? 0;
      const barHeight = (barVolume / maximumVolume) * volumeAvailableHeight;
      context.fillStyle = rising
        ? "rgba(34, 221, 178, .42)"
        : "rgba(255, 84, 123, .42)";
      context.fillRect(
        x - candleWidth / 2,
        chartRect.y + chartRect.height - barHeight,
        candleWidth,
        barHeight,
      );
    }

    if (highSwings.has(bar.time) || lowSwings.has(bar.time)) {
      const isHigh = highSwings.has(bar.time);
      const y = priceScale.priceToY(isHigh ? bar.high : bar.low) + (isHigh ? -7 : 7);
      context.fillStyle = isHigh ? "#ff567c" : "#18dfb0";
      context.beginPath();
      context.moveTo(x, y + (isHigh ? 4 : -4));
      context.lineTo(x - 4, y + (isHigh ? -3 : 3));
      context.lineTo(x + 4, y + (isHigh ? -3 : 3));
      context.closePath();
      context.fill();
    }
  });

  const latest = visibleBars[visibleBars.length - 1]?.bar;
  if (latest) {
    const y = priceScale.priceToY(latest.close);
    context.strokeStyle = "rgba(79, 215, 255, .7)";
    context.setLineDash([3, 3]);
    context.beginPath();
    context.moveTo(chartRect.x, y);
    context.lineTo(chartRect.x + chartRect.width, y);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = "#4fd7ff";
    context.fillRect(chartRect.x + chartRect.width + 1, y - 7, plotInsets.right - 2, 14);
    context.fillStyle = "#061326";
    context.font = "8px Consolas, monospace";
    context.fillText(formatPrice(latest.close), chartRect.x + chartRect.width + 3, y + 3);
  }

  for (const drawing of state.drawings) {
    if (!drawing.visible) continue;
    const startIndex = visibleBars.find(({ bar }) => bar.time >= drawing.start.time)
      ?.index;
    const endIndex = visibleBars.find(({ bar }) => bar.time >= drawing.end.time)?.index;
    if (startIndex === undefined) continue;
    const startX = timeScale.timeToX(startIndex + 0.5);
    const endX = timeScale.timeToX((endIndex ?? startIndex) + 0.5);
    const startY = priceScale.priceToY(drawing.start.price);
    const endY = priceScale.priceToY(drawing.end.price);
    context.strokeStyle = drawing.color;
    context.fillStyle = drawing.color;
    context.lineWidth = drawing.lineWidth;
    context.setLineDash(drawing.type === "ray" ? [5, 3] : []);

    if (drawing.type === "horizontal_line") {
      context.beginPath();
      context.moveTo(chartRect.x, startY);
      context.lineTo(chartRect.x + chartRect.width, startY);
      context.stroke();
    } else if (drawing.type === "rectangle") {
      context.strokeRect(
        Math.min(startX, endX),
        Math.min(startY, endY),
        Math.abs(endX - startX),
        Math.abs(endY - startY),
      );
    } else if (drawing.type === "text") {
      context.font = "11px sans-serif";
      context.fillText(drawing.text, startX, startY);
    } else {
      let endPointX = endX;
      if (drawing.type === "ray" && endX !== startX) {
        endPointX = endX > startX
          ? chartRect.x + chartRect.width
          : chartRect.x;
      }
      context.beginPath();
      context.moveTo(startX, startY);
      context.lineTo(endPointX, drawing.type === "ray"
        ? startY + ((endY - startY) * (endPointX - startX) / (endX - startX || 1))
        : endY);
      context.stroke();
    }
    context.setLineDash([]);
  }

  if (!state.compact) {
    context.fillStyle = "#72849a";
    context.font = "8px Consolas, monospace";
    for (let tick = 0; tick <= 3; tick += 1) {
      const logicalIndex = visibleRange.from +
        ((visibleRange.to - visibleRange.from) * tick) / 3;
      const nearest = visibleBars.reduce((best, item) =>
        Math.abs(item.index + 0.5 - logicalIndex) <
        Math.abs(best.index + 0.5 - logicalIndex) ? item : best,
      visibleBars[0]);
      const x = timeScale.timeToX(logicalIndex);
      context.fillText(formatTime(nearest.bar.time, interval), x - 20, height - 5);
    }
  }

  if (state.crosshair) {
    const { x, y } = state.crosshair;
    if (
      x >= chartRect.x &&
      x <= chartRect.x + chartRect.width &&
      y >= chartRect.y &&
      y <= priceRect.y + priceRect.height
    ) {
      context.strokeStyle = "rgba(204, 220, 236, .55)";
      context.setLineDash([2, 3]);
      context.beginPath();
      context.moveTo(x, chartRect.y);
      context.lineTo(x, chartRect.y + chartRect.height);
      context.moveTo(chartRect.x, y);
      context.lineTo(chartRect.x + chartRect.width, y);
      context.stroke();
      context.setLineDash([]);

      const selectedPrice = priceScale.yToPrice(y);
      const selectedBar = visibleBars.reduce((best, item) =>
        Math.abs(item.index + 0.5 - timeScale.xToTime(x)) <
        Math.abs(best.index + 0.5 - timeScale.xToTime(x)) ? item : best,
      visibleBars[0]);
      context.fillStyle = "#183b58";
      context.fillRect(chartRect.x + chartRect.width + 1, y - 7, plotInsets.right - 2, 14);
      context.fillStyle = "#dcecff";
      context.font = "8px Consolas, monospace";
      context.fillText(formatPrice(selectedPrice), chartRect.x + chartRect.width + 3, y + 3);
      context.fillStyle = "#183b58";
      context.fillRect(x - 23, height - 14, 46, 12);
      context.fillStyle = "#dcecff";
      context.fillText(formatTime(selectedBar.bar.time, state.interval), x - 21, height - 5);
    }
  }

  context.fillStyle = "#4fd7ff";
  context.font = "8px Consolas, monospace";
  context.fillText("CANDLES", chartRect.x, height - 5);
  if (state.depthEnabled && state.depthSynced) {
    context.fillStyle = "#d773f0";
    context.fillText("LIVE DEPTH · RIGHT EDGE", chartRect.x + 62, height - 5);
  }
}

export function CandlestickChart({
  bars,
  bids = [],
  asks = [],
  depthEnabled = false,
  depthSynced = false,
  swings = { highs: [], lows: [] },
  compact = false,
  interval = "5m",
  activeDrawingTool = "cursor",
  drawings = [],
  onDrawingsChange,
}: CandlestickChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CanvasChartEngine | null>(null);
  const pendingDrawingRef = useRef<DrawingObject | null>(null);
  const renderState = useRef<RenderState>({
    bids,
    asks,
    depthEnabled,
    depthSynced,
    swings,
    crosshair: null,
    compact,
    interval,
    drawings,
  });
  const pointerRef = useRef<{ x: number; range: VisibleRange } | null>(null);
  renderState.current = {
    bids,
    asks,
    depthEnabled,
    depthSynced,
    swings,
    crosshair: renderState.current.crosshair,
    compact,
    interval,
    drawings,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new CanvasChartEngine(
      canvas,
      (context, frame) => drawCandlesticks(context, frame, renderState.current, renderState.current.interval),
      { visibleBars: compact ? 35 : 150 },
    );
    engineRef.current = engine;
    engine.setData(bars);
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [compact]);

  useEffect(() => {
    engineRef.current?.setData(bars);
  }, [bars]);

  useEffect(() => {
    engineRef.current?.invalidate();
  }, [bids, asks, depthEnabled, depthSynced, swings, drawings]);

  const pointerPosition = (event: PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };

  const pointToDrawingPoint = (point: { x: number; y: number }): DrawingPoint | null => {
    const engine = engineRef.current;
    if (!engine) return null;
    const range = engine.getVisibleRange();
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const bounds = canvas.getBoundingClientRect();
    const chartRect = {
      x: plotInsets.left,
      y: plotInsets.top,
      width: Math.max(1, bounds.width - plotInsets.left - plotInsets.right),
      height: Math.max(1, bounds.height - plotInsets.top - plotInsets.bottom),
    };
    const logicalIndex = engine.xToLogicalIndex(point.x, chartRect);
    if (logicalIndex === null) return null;
    const nearestIndex = Math.max(
      0,
      Math.min(bars.length - 1, Math.round(logicalIndex - 0.5)),
    );
    const bar = bars[nearestIndex];
    if (!bar) return null;
    const priceRange = getVisiblePriceRange(bars, range);
    const priceScale = priceRange
      ? createPriceScale(priceRange, {
          ...chartRect,
          height: Math.max(1, chartRect.height * 0.83),
        })
      : null;
    if (!priceScale) return null;
    return {
      time: bar.time,
      price: priceScale.yToPrice(point.y),
    };
  };

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    const point = pointerPosition(event);
    if (activeDrawingTool !== "cursor") {
      const drawingPoint = pointToDrawingPoint(point);
      if (!drawingPoint) return;
      pendingDrawingRef.current = {
        id: createDrawingId(),
        type: activeDrawingTool,
        start: drawingPoint,
        end: drawingPoint,
        text: activeDrawingTool === "text" ? "AXEN" : undefined,
        color: "#4fd7ff",
        lineWidth: 2,
        locked: false,
        visible: true,
      } as DrawingObject;
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    pointerRef.current = {
      x: point.x,
      range: engineRef.current?.getVisibleRange() ?? { from: 0, to: bars.length },
    };
    event.currentTarget.style.cursor = "grabbing";
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = pointerPosition(event);
    const drag = pointerRef.current;
    if (pendingDrawingRef.current) {
      const drawingPoint = pointToDrawingPoint(point);
      if (drawingPoint) {
        pendingDrawingRef.current = {
          ...pendingDrawingRef.current,
          end: drawingPoint,
        };
        renderState.current.drawings = [
          ...drawings,
          pendingDrawingRef.current,
        ];
        engineRef.current?.invalidate();
      }
      return;
    }
    if (drag && event.buttons === 1) {
      const bounds = event.currentTarget.getBoundingClientRect();
      const chartWidth = Math.max(1, bounds.width - plotInsets.left - plotInsets.right);
      const delta = -((point.x - drag.x) / chartWidth) *
        (drag.range.to - drag.range.from);
      engineRef.current?.setVisibleRange({
        from: drag.range.from + delta,
        to: drag.range.to + delta,
      });
    }
    renderState.current.crosshair = point;
    engineRef.current?.invalidate();
  };

  const handlePointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    if (pendingDrawingRef.current) {
      const pending = pendingDrawingRef.current;
      pendingDrawingRef.current = null;
      onDrawingsChange?.([...drawings, pending]);
      renderState.current.drawings = [...drawings, pending];
      engineRef.current?.invalidate();
    }
    pointerRef.current = null;
    event.currentTarget.style.cursor = "crosshair";
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const resetViewport = () => engineRef.current?.fitContent();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handleWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault();
      const bounds = canvas.getBoundingClientRect();
      const plotRect = {
        x: plotInsets.left,
        y: plotInsets.top,
        width: Math.max(1, bounds.width - plotInsets.left - plotInsets.right),
        height: Math.max(1, bounds.height - plotInsets.top - plotInsets.bottom),
      };
      const anchor = engineRef.current?.xToLogicalIndex(
        event.clientX - bounds.left,
        plotRect,
      );
      if (anchor !== null && anchor !== undefined) {
        engineRef.current?.zoom(anchor, event.deltaY < 0 ? 0.85 : 1.18);
      }
    };
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", handleWheel);
  }, []);

  return (
    <div className={`advanced-engine-chart${compact ? " compact" : ""}`}>
      <canvas
        ref={canvasRef}
        className={`advanced-chart-canvas${compact ? " advanced-mini-canvas" : ""}`}
        aria-label="Interactive candlestick chart with optional live depth"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (!pointerRef.current) {
            renderState.current.crosshair = null;
            engineRef.current?.invalidate();
          }
        }}
        style={{ touchAction: "none", cursor: pointerRef.current ? "grabbing" : "crosshair" }}
      />
      {!compact && (
        <button
          className="advanced-chart-fit"
          onClick={resetViewport}
          type="button"
          aria-label="Fit all loaded candles"
          title="Fit loaded candles"
        >
          FIT
        </button>
      )}
    </div>
  );
}
