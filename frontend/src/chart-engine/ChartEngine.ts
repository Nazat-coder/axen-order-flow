import { createPriceScale, createTimeScale, getVisiblePriceRange } from "./scales";
import { createRenderScheduler } from "./renderScheduler";
import {
  clampVisibleRange,
  fitVisibleRange,
  panVisibleRange,
  preserveVisibleRange,
  zoomVisibleRange,
} from "./viewport";
import type {
  ChartEngine as ChartEngineApi,
  ChartFrame,
  ChartRect,
  ChartRenderer,
  OhlcBar,
  PriceScaleMode,
  VisibleRange,
  VisibleBar,
} from "./types";

export type CanvasChartEngineOptions = {
  visibleBars?: number;
  priceScaleMode?: PriceScaleMode;
  referencePrice?: number;
};

export function validateOhlcBars(bars: readonly OhlcBar[]): void {
  let previousTime = Number.NEGATIVE_INFINITY;
  for (const bar of bars) {
    if (
      !Number.isFinite(bar.time) ||
      !Number.isFinite(bar.open) ||
      !Number.isFinite(bar.high) ||
      !Number.isFinite(bar.low) ||
      !Number.isFinite(bar.close) ||
      (bar.volume !== undefined &&
        (!Number.isFinite(bar.volume) || bar.volume < 0))
    ) {
      throw new TypeError("Chart data must contain finite OHLC values and non-negative volume");
    }
    if (bar.time <= previousTime) {
      throw new RangeError("Chart data timestamps must be strictly increasing");
    }
    if (
      bar.low > bar.high ||
      bar.low > Math.min(bar.open, bar.close) ||
      bar.high < Math.max(bar.open, bar.close)
    ) {
      throw new RangeError("Chart candle OHLC values are inconsistent");
    }
    previousTime = bar.time;
  }
}

export class CanvasChartEngine implements ChartEngineApi {
  private readonly context: CanvasRenderingContext2D;
  private readonly renderer: ChartRenderer;
  private readonly scheduler: ReturnType<typeof createRenderScheduler>;
  private readonly resizeObserver: ResizeObserver | null;
  private readonly fallbackResize: () => void;
  private readonly priceScaleMode: PriceScaleMode;
  private readonly referencePrice: number | undefined;
  private readonly visibleBars: number;
  private data: OhlcBar[] = [];
  private visibleRange: VisibleRange = { from: 0, to: 1 };
  private destroyed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    renderer: ChartRenderer,
    options: CanvasChartEngineOptions = {},
  ) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D context is unavailable");

    this.context = context;
    this.renderer = renderer;
    this.visibleBars = options.visibleBars ?? 300;
    this.priceScaleMode = options.priceScaleMode ?? "linear";
    this.referencePrice = options.referencePrice;
    this.scheduler = createRenderScheduler(() => this.draw());
    this.fallbackResize = () => this.resize();
    this.resizeObserver = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(this.fallbackResize);
    this.resizeObserver?.observe(canvas);
    if (!this.resizeObserver) window.addEventListener("resize", this.fallbackResize);
    this.resize();
  }

  setData(bars: readonly OhlcBar[]): void {
    validateOhlcBars(bars);
    const previousLength = this.data.length;
    this.data = bars.map((bar) => ({ ...bar }));
    this.visibleRange = preserveVisibleRange(
      this.visibleRange,
      previousLength,
      this.data.length,
      this.visibleBars,
    ) ?? { from: 0, to: 1 };
    this.scheduler.request();
  }

  update(bar: OhlcBar): void {
    validateOhlcBars([bar]);
    const last = this.data[this.data.length - 1];
    if (last && bar.time < last.time) {
      throw new RangeError("Chart updates must not precede the latest candle");
    }
    if (last?.time === bar.time) this.data[this.data.length - 1] = { ...bar };
    else this.data.push({ ...bar });
    if (this.visibleRange.to >= this.data.length - 1.001) {
      const span = this.visibleRange.to - this.visibleRange.from;
      this.visibleRange = { from: Math.max(0, this.data.length - span), to: this.data.length };
    }
    this.scheduler.request();
  }

  setVisibleRange(range: VisibleRange): void {
    const clamped = clampVisibleRange(range, this.data.length);
    if (!clamped) return;
    this.visibleRange = clamped;
    this.scheduler.request();
  }

  getVisibleRange(): VisibleRange {
    return { ...this.visibleRange };
  }

  xToLogicalIndex(x: number, plotRect: ChartRect): number | null {
    const scale = createTimeScale(this.visibleRange, plotRect);
    if (!scale || !Number.isFinite(x)) return null;
    return scale.xToTime(x);
  }

  fitContent(visibleBars = this.visibleBars): void {
    const range = fitVisibleRange(this.data.length, visibleBars);
    if (!range) return;
    this.visibleRange = range;
    this.scheduler.request();
  }

  pan(logicalDelta: number): void {
    const range = panVisibleRange(this.visibleRange, logicalDelta);
    if (!range) return;
    this.setVisibleRange(range);
  }

  zoom(anchorIndex: number, factor: number): void {
    const range = zoomVisibleRange(this.visibleRange, anchorIndex, factor);
    if (!range) return;
    this.setVisibleRange(range);
  }

  invalidate(): void {
    this.scheduler.request();
  }

  resize(): void {
    if (this.destroyed) return;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width <= 0 || height <= 0) return;

    const ratio = window.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
    if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.scheduler.request();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.resizeObserver?.disconnect();
    if (!this.resizeObserver) window.removeEventListener("resize", this.fallbackResize);
    this.scheduler.dispose();
  }

  private draw(): void {
    if (this.destroyed) return;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width <= 0 || height <= 0) return;

    const plotRect = { x: 0, y: 0, width, height };
    const first = Math.max(0, Math.floor(this.visibleRange.from));
    const end = Math.min(this.data.length, Math.ceil(this.visibleRange.to));
    const visibleBars: VisibleBar[] = [];
    for (let index = first; index < end; index += 1) {
      const bar = this.data[index];
      if (bar) visibleBars.push({ index, bar });
    }
    const priceRange = getVisiblePriceRange(
      this.data,
      this.visibleRange,
      this.priceScaleMode,
    );
    const referencePrice = this.referencePrice ??
      visibleBars[0]?.bar.close;
    const frame: ChartFrame = {
      width,
      height,
      plotRect,
      visibleRange: { ...this.visibleRange },
      priceRange,
      visibleBars,
      timeScale: createTimeScale(this.visibleRange, plotRect),
      priceScale: priceRange
        ? createPriceScale(
            priceRange,
            plotRect,
            this.priceScaleMode,
            referencePrice,
          )
        : null,
    };

    this.context.clearRect(0, 0, width, height);
    this.renderer(this.context, frame);
  }
}
