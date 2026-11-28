import type {
  ChartRect,
  PriceRange,
  PriceScale,
  PriceScaleMode,
  TimeScale,
  VisibleRange,
} from "./types";

function isValidRect(rect: ChartRect): boolean {
  return Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0;
}

export function createTimeScale(
  range: VisibleRange,
  rect: ChartRect,
): TimeScale | null {
  const span = range.to - range.from;
  if (
    !Number.isFinite(range.from) ||
    !Number.isFinite(range.to) ||
    span <= 0 ||
    !isValidRect(rect)
  ) {
    return null;
  }

  return {
    timeToX: (logicalIndex) =>
      rect.x + ((logicalIndex - range.from) / span) * rect.width,
    xToTime: (x) => range.from + ((x - rect.x) / rect.width) * span,
  };
}

export function createPriceScale(
  range: PriceRange,
  rect: ChartRect,
  mode: PriceScaleMode = "linear",
  referencePrice?: number,
): PriceScale | null {
  if (
    !Number.isFinite(range.min) ||
    !Number.isFinite(range.max) ||
    range.max <= range.min ||
    !isValidRect(rect)
  ) {
    return null;
  }

  let transform: (price: number) => number;
  let inverse: (value: number) => number;
  if (mode === "log") {
    if (range.min <= 0) return null;
    transform = Math.log;
    inverse = Math.exp;
  } else if (mode === "percentage") {
    if (!referencePrice || !Number.isFinite(referencePrice) || referencePrice <= 0) {
      return null;
    }
    transform = (price) => ((price / referencePrice) - 1) * 100;
    inverse = (value) => referencePrice * (1 + value / 100);
  } else {
    transform = (price) => price;
    inverse = (value) => value;
  }

  const minimum = transform(range.min);
  const maximum = transform(range.max);
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || maximum <= minimum) {
    return null;
  }

  const transformedSpan = maximum - minimum;
  return {
    priceToY: (price) => {
      const value = transform(price);
      return rect.y + rect.height - ((value - minimum) / transformedSpan) * rect.height;
    },
    yToPrice: (y) => {
      const value = maximum - ((y - rect.y) / rect.height) * transformedSpan;
      return inverse(value);
    },
  };
}

export function getVisiblePriceRange(
  bars: readonly { low: number; high: number }[],
  range: VisibleRange,
  mode: PriceScaleMode = "linear",
): PriceRange | null {
  const start = Math.max(0, Math.floor(range.from));
  const end = Math.min(bars.length, Math.ceil(range.to));
  if (end <= start) return null;

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let index = start; index < end; index += 1) {
    const bar = bars[index];
    if (!bar || !Number.isFinite(bar.low) || !Number.isFinite(bar.high)) continue;
    if (mode === "log" && (bar.low <= 0 || bar.high <= 0)) continue;
    min = Math.min(min, bar.low);
    max = Math.max(max, bar.high);
  }

  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (max === min) {
    const padding = mode === "log"
      ? min * 0.001
      : Math.max(Math.abs(min) * 0.001, 1e-8);
    min -= padding;
    max += padding;
  }
  return { min, max };
}
