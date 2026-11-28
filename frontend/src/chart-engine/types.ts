export type OhlcBar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
};

export type VisibleRange = {
  from: number;
  to: number;
};

export type PriceRange = {
  min: number;
  max: number;
};

export type ChartRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PriceScaleMode = "linear" | "log" | "percentage";

export type TimeScale = {
  timeToX: (logicalIndex: number) => number;
  xToTime: (x: number) => number;
};

export type PriceScale = {
  priceToY: (price: number) => number;
  yToPrice: (y: number) => number;
};

export type VisibleBar = {
  index: number;
  bar: OhlcBar;
};

export type ChartFrame = {
  width: number;
  height: number;
  plotRect: ChartRect;
  visibleRange: VisibleRange;
  priceRange: PriceRange | null;
  visibleBars: VisibleBar[];
  timeScale: TimeScale | null;
  priceScale: PriceScale | null;
};

export type ChartRenderer = (
  context: CanvasRenderingContext2D,
  frame: ChartFrame,
) => void;

export type ChartEngine = {
  setData: (bars: readonly OhlcBar[]) => void;
  update: (bar: OhlcBar) => void;
  setVisibleRange: (range: VisibleRange) => void;
  getVisibleRange: () => VisibleRange;
  xToLogicalIndex: (x: number, plotRect: ChartRect) => number | null;
  fitContent: (visibleBars?: number) => void;
  pan: (logicalDelta: number) => void;
  zoom: (anchorIndex: number, factor: number) => void;
  invalidate: () => void;
  resize: () => void;
  destroy: () => void;
};
