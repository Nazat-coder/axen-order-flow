import { describe, expect, it, vi } from "vitest";
import { validateOhlcBars } from "./ChartEngine";
import { createPriceScale, createTimeScale, getVisiblePriceRange } from "./scales";
import { createRenderScheduler } from "./renderScheduler";
import {
  clampVisibleRange,
  fitVisibleRange,
  panVisibleRange,
  preserveVisibleRange,
  zoomVisibleRange,
} from "./viewport";
import {
  createDrawingHistory,
  deserializeDrawings,
  serializeDrawings,
  validateDrawing,
  type DrawingObject,
} from "./drawings";
import { getIndicatorDefinition } from "./indicatorRegistry";

const rect = { x: 10, y: 20, width: 200, height: 100 };

describe("chart scales", () => {
  it("maps logical time coordinates in both directions", () => {
    const scale = createTimeScale({ from: 10, to: 20 }, rect);

    expect(scale?.timeToX(15)).toBe(110);
    expect(scale?.xToTime(110)).toBe(15);
  });

  it("supports linear, logarithmic, and percentage price transforms", () => {
    const linear = createPriceScale({ min: 10, max: 30 }, rect);
    expect(linear?.priceToY(20)).toBe(70);
    expect(linear?.yToPrice(70)).toBe(20);

    const logarithmic = createPriceScale({ min: 10, max: 100 }, rect, "log");
    expect(logarithmic?.yToPrice(logarithmic.priceToY(25))).toBeCloseTo(25);

    const percentage = createPriceScale(
      { min: 90, max: 110 },
      rect,
      "percentage",
      100,
    );
    expect(percentage?.priceToY(100)).toBeCloseTo(70);
    expect(percentage?.yToPrice(70)).toBeCloseTo(100);
  });

  it("rejects unusable ranges and finds only visible candle extrema", () => {
    expect(createTimeScale({ from: 2, to: 2 }, rect)).toBeNull();
    expect(createPriceScale({ min: -1, max: 5 }, rect, "log")).toBeNull();
    expect(getVisiblePriceRange([
      { low: 2, high: 5 },
      { low: 1, high: 8 },
      { low: 4, high: 6 },
    ], { from: 1, to: 3 })).toEqual({ min: 1, max: 8 });
    expect(getVisiblePriceRange(
      [{ low: 10, high: 10 }],
      { from: 0, to: 1 },
    )).toEqual({ min: 9.99, max: 10.01 });
  });
});

describe("chart viewport", () => {
  it("fits, pans, zooms around an anchor, and clamps to loaded data", () => {
    const fitted = fitVisibleRange(1_000, 100);
    expect(fitted).toEqual({ from: 900, to: 1_000 });
    expect(panVisibleRange(fitted!, -20)).toEqual({ from: 880, to: 980 });

    const zoomed = zoomVisibleRange(fitted!, 950, 0.5);
    expect(zoomed).toEqual({ from: 925, to: 975 });
    expect(clampVisibleRange({ from: -10, to: 20 }, 100)).toEqual({
      from: 0,
      to: 30,
    });
    expect(fitVisibleRange(0)).toBeNull();
  });

  it("keeps a panned range stable while continuing to follow the latest data", () => {
    expect(preserveVisibleRange({ from: 20, to: 40 }, 100, 110, 30)).toEqual({
      from: 20,
      to: 40,
    });
    expect(preserveVisibleRange({ from: 70, to: 100 }, 100, 101, 30)).toEqual({
      from: 71,
      to: 101,
    });
    expect(preserveVisibleRange({ from: 0, to: 1 }, 0, 100, 30)).toEqual({
      from: 70,
      to: 100,
    });
  });
});

describe("chart input validation and rendering schedule", () => {
  it("rejects unordered or inconsistent OHLC data", () => {
    expect(() => validateOhlcBars([
      { time: 2, open: 2, high: 3, low: 1, close: 2 },
      { time: 1, open: 2, high: 3, low: 1, close: 2 },
    ])).toThrow("strictly increasing");
    expect(() => validateOhlcBars([
      { time: 1, open: 2, high: 1, low: 3, close: 2 },
    ])).toThrow("inconsistent");
    expect(() => validateOhlcBars([
      { time: 1, open: 2, high: 3, low: 1, close: 2, volume: -1 },
    ])).toThrow("non-negative volume");
  });

  it("coalesces queued frames and cancels pending work on disposal", () => {
    const render = vi.fn();
    const pending = new Map<number, FrameRequestCallback>();
    let nextHandle = 0;
    const requestFrame = (callback: FrameRequestCallback) => {
      const handle = ++nextHandle;
      pending.set(handle, callback);
      return handle;
    };
    const cancelFrame = (handle: number) => pending.delete(handle);
    const scheduler = createRenderScheduler(render, requestFrame, cancelFrame);

    scheduler.request();
    scheduler.request();
    expect(pending.size).toBe(1);
    const firstFrame = pending.get(1);
    pending.delete(1);
    firstFrame?.(0);
    expect(render).toHaveBeenCalledOnce();

    scheduler.request();
    scheduler.dispose();
    expect(pending.size).toBe(0);
    scheduler.request();
    expect(pending.size).toBe(0);
  });
});

describe("chart drawing and indicator registries", () => {
  const trend: DrawingObject = {
    id: "trend-1",
    type: "trend_line",
    start: { time: 100, price: 10 },
    end: { time: 200, price: 12 },
    color: "#4fd7ff",
    lineWidth: 2,
    locked: false,
    visible: true,
  };

  it("validates, serializes, and restores drawings", () => {
    expect(validateDrawing(trend)).toBe(true);
    expect(deserializeDrawings(serializeDrawings([trend]))).toEqual([trend]);
    expect(deserializeDrawings("{invalid")).toEqual([]);
  });

  it("supports undo and redo without mutating drawing snapshots", () => {
    const history = createDrawingHistory([trend]);
    history.commit([]);
    expect(history.get()).toEqual([]);
    expect(history.undo()).toEqual([trend]);
    expect(history.redo()).toEqual([]);
  });

  it("returns only registered indicator definitions", () => {
    expect(getIndicatorDefinition("VWAP")?.defaultPeriod).toBe(0);
    expect(getIndicatorDefinition("VWAP")?.overlay).toBe(true);
    expect(getIndicatorDefinition("RSI")).toMatchObject({
      category: "momentum",
      overlay: false,
      defaultPeriod: 14,
      repaintBehavior: "updates-current-bar",
    });
    expect(getIndicatorDefinition("ORB")?.repaintBehavior).toBe("session-range");
    expect(getIndicatorDefinition("BB")?.dataRequirements).toEqual(["OHLC"]);
  });
});
