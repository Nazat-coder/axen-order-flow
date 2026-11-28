import type { VisibleRange } from "./types";

export function fitVisibleRange(
  dataLength: number,
  visibleBars = 300,
): VisibleRange | null {
  if (!Number.isInteger(dataLength) || dataLength <= 0) return null;
  const count = Number.isFinite(visibleBars)
    ? Math.max(1, Math.floor(visibleBars))
    : dataLength;
  return {
    from: Math.max(0, dataLength - count),
    to: dataLength,
  };
}

export function preserveVisibleRange(
  range: VisibleRange,
  previousLength: number,
  nextLength: number,
  defaultVisibleBars: number,
): VisibleRange | null {
  const followingLatest = previousLength === 0 || range.to >= previousLength - 0.001;
  if (followingLatest) {
    const span = previousLength === 0
      ? defaultVisibleBars
      : range.to - range.from;
    return fitVisibleRange(nextLength, span || defaultVisibleBars);
  }
  return clampVisibleRange(range, nextLength) ??
    fitVisibleRange(nextLength, defaultVisibleBars);
}

export function panVisibleRange(
  range: VisibleRange,
  logicalDelta: number,
): VisibleRange | null {
  if (
    !Number.isFinite(range.from) ||
    !Number.isFinite(range.to) ||
    range.to <= range.from ||
    !Number.isFinite(logicalDelta)
  ) {
    return null;
  }
  return {
    from: range.from + logicalDelta,
    to: range.to + logicalDelta,
  };
}

export function zoomVisibleRange(
  range: VisibleRange,
  anchorIndex: number,
  factor: number,
  minimumSpan = 1,
): VisibleRange | null {
  const span = range.to - range.from;
  if (
    !Number.isFinite(span) ||
    span <= 0 ||
    !Number.isFinite(anchorIndex) ||
    !Number.isFinite(factor) ||
    factor <= 0 ||
    !Number.isFinite(minimumSpan) ||
    minimumSpan <= 0
  ) {
    return null;
  }

  const anchorRatio = (anchorIndex - range.from) / span;
  const nextSpan = Math.max(minimumSpan, span * factor);
  const from = anchorIndex - anchorRatio * nextSpan;
  return { from, to: from + nextSpan };
}

export function clampVisibleRange(
  range: VisibleRange,
  dataLength: number,
  minimumSpan = 1,
): VisibleRange | null {
  if (
    !Number.isFinite(range.from) ||
    !Number.isFinite(range.to) ||
    !Number.isInteger(dataLength) ||
    dataLength <= 0 ||
    !Number.isFinite(minimumSpan) ||
    minimumSpan <= 0 ||
    range.to <= range.from
  ) {
    return null;
  }

  const span = Math.min(dataLength, Math.max(minimumSpan, range.to - range.from));
  let from = range.from;
  let to = from + span;
  if (from < 0) {
    to -= from;
    from = 0;
  }
  if (to > dataLength) {
    from -= to - dataLength;
    to = dataLength;
  }
  return { from: Math.max(0, from), to };
}
