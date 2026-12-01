import type { FootprintBar } from "./footprint";

export type IndicatorCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type MovingAverageType = "SMA" | "EMA" | "WMA" | "VWMA" | "RMA" | "HMA";

export type IndicatorPoint = { time: number; value: number };
export type SupertrendPoint = IndicatorPoint & { direction: "up" | "down" };
export type BollingerBandPoint = {
  time: number;
  middle: number;
  upper: number;
  lower: number;
};
export type OpeningRangePoint = {
  time: number;
  high: number;
  low: number;
  rangeStart: number;
};

export type VolumeProfileLevel = {
  price: number;
  buy: number;
  sell: number;
  volume: number;
  delta: number;
};

export type FixedRangeProfile = {
  levels: VolumeProfileLevel[];
  estimated: boolean;
};

export type VolumeProfileLevels = {
  poc: VolumeProfileLevel;
  vah: VolumeProfileLevel;
  val: VolumeProfileLevel;
  highVolumeNodes: VolumeProfileLevel[];
  lowVolumeNodes: VolumeProfileLevel[];
};

export type TimedPoc = { price: number; endTime: number };
export type UtcPeriod = "day" | "week" | "month";

export function getUtcPeriodBounds(time: number, period: UtcPeriod): { start: number; end: number } {
  const date = new Date(time * 1000);
  const dayStart = Math.floor(time / 86_400) * 86_400;
  let start = dayStart;
  let nextStart = dayStart + 86_400;
  if (period === "week") {
    start -= ((date.getUTCDay() + 6) % 7) * 86_400;
    nextStart = start + 7 * 86_400;
  } else if (period === "month") {
    start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
    nextStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 1000;
  }
  return { start, end: nextStart - 1 };
}

export function calculateVolumeProfileLevels(
  profile: VolumeProfileLevel[],
  valueAreaRatio = 0.7,
): VolumeProfileLevels | null {
  const levels = profile.filter((level) => level.volume > 0).sort((left, right) => left.price - right.price);
  if (!levels.length) return null;

  const pocIndex = levels.reduce(
    (bestIndex, level, index) => level.volume > levels[bestIndex].volume ? index : bestIndex,
    0,
  );
  const totalVolume = levels.reduce((total, level) => total + level.volume, 0);
  const targetVolume = totalVolume * Math.max(0, Math.min(valueAreaRatio, 1));
  let valueAreaVolume = levels[pocIndex].volume;
  let lowIndex = pocIndex;
  let highIndex = pocIndex;
  while (valueAreaVolume < targetVolume && (lowIndex > 0 || highIndex < levels.length - 1)) {
    const lowerVolume = lowIndex > 0 ? levels[lowIndex - 1].volume : -1;
    const upperVolume = highIndex < levels.length - 1 ? levels[highIndex + 1].volume : -1;
    if (upperVolume >= lowerVolume) {
      highIndex += 1;
      valueAreaVolume += levels[highIndex].volume;
    } else {
      lowIndex -= 1;
      valueAreaVolume += levels[lowIndex].volume;
    }
  }

  const maxVolume = levels.reduce((maximum, level) => Math.max(maximum, level.volume), 0);
  const highVolumeNodes = levels.filter((level, index) => {
    if (index === 0 || index === levels.length - 1) return false;
    const previous = levels[index - 1].volume;
    const next = levels[index + 1].volume;
    return level.volume >= previous && level.volume >= next && level.volume >= maxVolume * 0.4 &&
      (level.volume > previous || level.volume > next);
  });
  const lowVolumeNodes = levels.filter((level, index) => {
    if (index === 0 || index === levels.length - 1) return false;
    const previous = levels[index - 1].volume;
    const next = levels[index + 1].volume;
    return level.volume <= previous && level.volume <= next && level.volume <= maxVolume * 0.6 &&
      (level.volume < previous || level.volume < next);
  });

  return {
    poc: levels[pocIndex],
    vah: levels[highIndex],
    val: levels[lowIndex],
    highVolumeNodes,
    lowVolumeNodes,
  };
}

export function selectVolumeProfileWindow(
  profile: VolumeProfileLevel[],
  currentPrice: number,
  maxLevels = 80,
): VolumeProfileLevel[] {
  const levels = profile
    .filter((level) => level.volume > 0)
    .sort((left, right) => left.price - right.price);
  const limit = Math.max(0, Math.floor(maxLevels));
  if (!levels.length || limit === 0) return [];
  if (levels.length <= limit) return levels.reverse();

  const targetPrice = Number.isFinite(currentPrice)
    ? currentPrice
    : levels[Math.floor(levels.length / 2)].price;
  const closestIndex = levels.reduce(
    (bestIndex, level, index) =>
      Math.abs(level.price - targetPrice) < Math.abs(levels[bestIndex].price - targetPrice)
        ? index
        : bestIndex,
    0,
  );
  const start = Math.min(
    Math.max(0, closestIndex - Math.floor(limit / 2)),
    levels.length - limit,
  );
  return levels.slice(start, start + limit).reverse();
}

export function findNakedPocLevels(pocs: TimedPoc[], candles: IndicatorCandle[]): number[] {
  const naked = pocs
    .filter(({ price, endTime }) =>
      !candles.some(
        (candle) =>
          candle.time >= endTime &&
          candle.low <= price &&
          candle.high >= price,
      ),
    )
    .map(({ price }) => price);
  return [...new Set(naked)];
}

function weightedMovingAverage(
  values: Array<number | null>,
  period: number,
): Array<number | null> {
  const result: Array<number | null> = Array(values.length).fill(null);
  const denominator = (period * (period + 1)) / 2;

  for (let index = period - 1; index < values.length; index += 1) {
    let weightedTotal = 0;
    let isComplete = true;
    for (let offset = 0; offset < period; offset += 1) {
      const value = values[index - period + 1 + offset];
      if (value === null) {
        isComplete = false;
        break;
      }
      weightedTotal += value * (offset + 1);
    }
    if (isComplete) result[index] = weightedTotal / denominator;
  }

  return result;
}

export function calculateVWAP(candles: IndicatorCandle[]): IndicatorPoint[] {
  let session = -1;
  let cumulativeVolume = 0;
  let cumulativePriceVolume = 0;
  const result: IndicatorPoint[] = [];

  candles.forEach((candle) => {
    const candleSession = Math.floor(candle.time / 86_400);
    if (candleSession !== session) {
      session = candleSession;
      cumulativeVolume = 0;
      cumulativePriceVolume = 0;
    }
    if (candle.volume > 0) {
      const typicalPrice = (candle.high + candle.low + candle.close) / 3;
      cumulativeVolume += candle.volume;
      cumulativePriceVolume += typicalPrice * candle.volume;
    }
    if (cumulativeVolume > 0) {
      result.push({ time: candle.time, value: cumulativePriceVolume / cumulativeVolume });
    }
  });

  return result;
}

export function calculateMovingAverage(
  candles: IndicatorCandle[],
  type: MovingAverageType,
  period: number,
): IndicatorPoint[] {
  if (!Number.isInteger(period) || period < 1 || candles.length < period) return [];

  const closes = candles.map((candle) => candle.close);
  let values: Array<number | null> = Array(candles.length).fill(null);

  if (type === "SMA") {
    for (let index = period - 1; index < closes.length; index += 1) {
      const window = closes.slice(index - period + 1, index + 1);
      values[index] = window.reduce((sum, value) => sum + value, 0) / period;
    }
  } else if (type === "EMA" || type === "RMA") {
    const seed = closes.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
    values[period - 1] = seed;
    const smoothing = type === "EMA" ? 2 / (period + 1) : 1 / period;
    for (let index = period; index < closes.length; index += 1) {
      const previous = values[index - 1];
      if (previous !== null) {
        values[index] =
          type === "EMA"
            ? closes[index] * smoothing + previous * (1 - smoothing)
            : (closes[index] + previous * (period - 1)) / period;
      }
    }
  } else if (type === "WMA") {
    values = weightedMovingAverage(closes, period);
  } else if (type === "VWMA") {
    for (let index = period - 1; index < closes.length; index += 1) {
      let weightedClose = 0;
      let totalVolume = 0;
      for (let offset = 0; offset < period; offset += 1) {
        const candle = candles[index - period + 1 + offset];
        weightedClose += candle.close * candle.volume;
        totalVolume += candle.volume;
      }
      if (totalVolume > 0) values[index] = weightedClose / totalVolume;
    }
  } else {
    const halfPeriod = Math.max(1, Math.floor(period / 2));
    const rootPeriod = Math.max(1, Math.round(Math.sqrt(period)));
    const half = weightedMovingAverage(closes, halfPeriod);
    const full = weightedMovingAverage(closes, period);
    const difference = closes.map((_, index) =>
      half[index] === null || full[index] === null
        ? null
        : 2 * half[index]! - full[index]!,
    );
    values = weightedMovingAverage(difference, rootPeriod);
  }

  return values.flatMap((value, index) =>
    value === null ? [] : [{ time: candles[index].time, value }],
  );
}

export function calculateRSI(
  candles: IndicatorCandle[],
  period: number,
): IndicatorPoint[] {
  if (!Number.isInteger(period) || period < 1 || candles.length <= period) return [];
  let averageGain = 0;
  let averageLoss = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = candles[index].close - candles[index - 1].close;
    averageGain += Math.max(change, 0);
    averageLoss += Math.max(-change, 0);
  }
  averageGain /= period;
  averageLoss /= period;
  const result: IndicatorPoint[] = [];
  const rsiValue = () => {
    if (averageGain === 0 && averageLoss === 0) return 50;
    if (averageLoss === 0) return 100;
    if (averageGain === 0) return 0;
    return 100 - 100 / (1 + averageGain / averageLoss);
  };
  result.push({ time: candles[period].time, value: rsiValue() });

  for (let index = period + 1; index < candles.length; index += 1) {
    const change = candles[index].close - candles[index - 1].close;
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    result.push({ time: candles[index].time, value: rsiValue() });
  }
  return result;
}

function calculateATRValues(
  candles: IndicatorCandle[],
  period: number,
): Array<number | null> {
  const values: Array<number | null> = Array(candles.length).fill(null);
  if (!Number.isInteger(period) || period < 1 || candles.length < period) return values;
  const trueRanges = candles.map((candle, index) => {
    if (index === 0) return candle.high - candle.low;
    const previousClose = candles[index - 1].close;
    return Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - previousClose),
      Math.abs(candle.low - previousClose),
    );
  });
  let average = trueRanges.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  values[period - 1] = average;
  for (let index = period; index < candles.length; index += 1) {
    average = (average * (period - 1) + trueRanges[index]) / period;
    values[index] = average;
  }
  return values;
}

export function calculateSupertrend(
  candles: IndicatorCandle[],
  period: number,
  multiplier: number,
): SupertrendPoint[] {
  if (
    !Number.isInteger(period) ||
    period < 1 ||
    !Number.isFinite(multiplier) ||
    multiplier <= 0 ||
    candles.length < period
  ) return [];

  const atr = calculateATRValues(candles, period);
  const result: SupertrendPoint[] = [];
  let finalUpper: number | null = null;
  let finalLower: number | null = null;
  let direction: "up" | "down" = "down";
  for (let index = 0; index < candles.length; index += 1) {
    const currentAtr = atr[index];
    if (currentAtr === null) continue;
    const candle = candles[index];
    const midpoint = (candle.high + candle.low) / 2;
    const basicUpper = midpoint + multiplier * currentAtr;
    const basicLower = midpoint - multiplier * currentAtr;
    const previous = candles[index - 1];
    const previousUpper: number | null = finalUpper;
    const previousLower: number | null = finalLower;
    if (previousUpper === null || previousLower === null) {
      finalUpper = basicUpper;
      finalLower = basicLower;
      result.push({ time: candle.time, value: finalUpper, direction });
      continue;
    }

    finalUpper = basicUpper < previousUpper ||
      (previous !== undefined && previous.close > previousUpper)
      ? basicUpper
      : previousUpper;
    finalLower = basicLower > previousLower ||
      (previous !== undefined && previous.close < previousLower)
      ? basicLower
      : previousLower;

    if (direction === "down" && candle.close > finalUpper) direction = "up";
    else if (direction === "up" && candle.close < finalLower) direction = "down";
    const value = direction === "up" ? finalLower : finalUpper;
    result.push({
      time: candle.time,
      value,
      direction,
    });
  }
  return result;
}

export function calculateBollingerBands(
  candles: IndicatorCandle[],
  period: number,
  deviations: number,
): BollingerBandPoint[] {
  if (
    !Number.isInteger(period) ||
    period < 1 ||
    !Number.isFinite(deviations) ||
    deviations <= 0 ||
    candles.length < period
  ) return [];

  return candles.slice(period - 1).map((candle, resultIndex) => {
    const index = resultIndex + period - 1;
    const window = candles.slice(index - period + 1, index + 1);
    const middle = window.reduce((sum, item) => sum + item.close, 0) / period;
    const variance = window.reduce((sum, item) => sum + (item.close - middle) ** 2, 0) / period;
    const offset = Math.sqrt(variance) * deviations;
    return {
      time: candle.time,
      middle,
      upper: middle + offset,
      lower: middle - offset,
    };
  });
}

export function calculateOpeningRange(
  candles: IndicatorCandle[],
  rangeMinutes = 15,
): OpeningRangePoint[] {
  if (!Number.isInteger(rangeMinutes) || rangeMinutes < 1 || rangeMinutes > 1440) return [];
  const rangeSeconds = rangeMinutes * 60;
  const intervals = candles.slice(1).flatMap((candle, index) => {
    const interval = candle.time - candles[index].time;
    return interval > 0 ? [interval] : [];
  });
  if (!intervals.length) return [];
  const candleInterval = Math.min(...intervals);
  if (candleInterval > rangeSeconds) return [];
  const ranges = new Map<number, { high: number; low: number; times: Set<number> }>();
  const result: OpeningRangePoint[] = [];
  for (const candle of candles) {
    const rangeStart = Math.floor(candle.time / 86_400) * 86_400;
    const rangeEnd = rangeStart + rangeSeconds;
    if (candle.time < rangeEnd) {
      if (!ranges.has(rangeStart) && candle.time !== rangeStart) continue;
      const current = ranges.get(rangeStart) ?? {
        high: Number.NEGATIVE_INFINITY,
        low: Number.POSITIVE_INFINITY,
        times: new Set<number>(),
      };
      ranges.set(rangeStart, {
        high: Math.max(current.high, candle.high),
        low: Math.min(current.low, candle.low),
        times: current.times.add(candle.time),
      });
      continue;
    }
    const range = ranges.get(rangeStart);
    if (!range) continue;
    let complete = true;
    for (let time = rangeStart; time < rangeEnd; time += candleInterval) {
      if (!range.times.has(time)) {
        complete = false;
        break;
      }
    }
    if (complete) result.push({ time: candle.time, rangeStart, high: range.high, low: range.low });
  }
  return result;
}

export function calculateFixedRangeVolumeProfile(
  bars: FootprintBar[],
  startTime: number,
  endTime: number,
  candles: IndicatorCandle[] = [],
): FixedRangeProfile {
  const start = Math.min(startTime, endTime);
  const end = Math.max(startTime, endTime);
  const levels = new Map<number, { buy: number; sell: number }>();
  const barVolumes = new Map<number, number>();

  bars
    .filter((bar) => bar.time >= start && bar.time <= end)
    .forEach((bar) => {
      let totalVolume = 0;
      bar.levels.forEach((level) => {
        const totals = levels.get(level.price) ?? { buy: 0, sell: 0 };
        totals.buy += level.buy;
        totals.sell += level.sell;
        levels.set(level.price, totals);
        totalVolume += level.buy + level.sell;
      });
      barVolumes.set(bar.time, totalVolume);
    });

  let estimated = false;
  candles
    .filter((candle) => candle.time >= start && candle.time <= end)
    .forEach((candle) => {
      const missingVolume = Math.max(candle.volume - (barVolumes.get(candle.time) ?? 0), 0);
      if (missingVolume === 0) return;
      estimated = true;

      const midpoint = Math.max(Math.abs((candle.high + candle.low) / 2), 0.00000001);
      const priceStep = 10 ** (Math.floor(Math.log10(midpoint)) - 4);
      const precision = Math.max(0, Math.ceil(-Math.log10(priceStep)));
      const quantize = (price: number) =>
        Number((Math.round(price / priceStep) * priceStep).toFixed(precision));
      const low = quantize(candle.low);
      const high = quantize(candle.high);
      const rangeSteps = Math.max(Math.round((high - low) / priceStep), 0);
      const sampleCount = Math.min(rangeSteps + 1, 100);
      const volumePerLevel = missingVolume / sampleCount;
      const isBuy = candle.close >= candle.open;
      for (let index = 0; index < sampleCount; index += 1) {
        const price =
          sampleCount === 1
            ? quantize((candle.high + candle.low + candle.close) / 3)
            : quantize(low + (index * rangeSteps * priceStep) / (sampleCount - 1));
        const totals = levels.get(price) ?? { buy: 0, sell: 0 };
        if (isBuy) totals.buy += volumePerLevel;
        else totals.sell += volumePerLevel;
        levels.set(price, totals);
      }
    });

  return {
    estimated,
    levels: [...levels.entries()]
      .sort(([left], [right]) => left - right)
      .map(([price, totals]) => ({
        price,
        buy: totals.buy,
        sell: totals.sell,
        volume: totals.buy + totals.sell,
        delta: totals.buy - totals.sell,
      })),
  };
}
