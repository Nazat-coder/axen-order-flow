import { describe, expect, it } from "vitest";
import {
  calculateVolumeProfileLevels,
  calculateFixedRangeVolumeProfile,
  calculateBollingerBands,
  calculateMovingAverage,
  calculateOpeningRange,
  calculateRSI,
  calculateSupertrend,
  calculateVWAP,
  findNakedPocLevels,
  getUtcPeriodBounds,
  selectVolumeProfileWindow,
  type IndicatorCandle,
} from "./indicators";
import type { FootprintBar } from "./footprint";

const candles: IndicatorCandle[] = [
  { time: 0, open: 9, high: 12, low: 8, close: 10, volume: 2 },
  { time: 60, open: 12, high: 15, low: 11, close: 13, volume: 1 },
  { time: 120, open: 17, high: 20, low: 14, close: 18, volume: 3 },
];

describe("chart indicators", () => {
  it("calculates session VWAP from candle typical price and volume", () => {
    expect(calculateVWAP(candles).map(({ value }) => value)).toEqual([
      10,
      11,
      85 / 6,
    ]);
  });

  it("calculates selected moving-average variants after their warm-up period", () => {
    expect(calculateMovingAverage(candles, "SMA", 2)).toEqual([
      { time: 60, value: 11.5 },
      { time: 120, value: 15.5 },
    ]);
    const ema = calculateMovingAverage(candles, "EMA", 2).map(({ value }) => value);
    expect(ema[0]).toBeCloseTo(11.5);
    expect(ema[1]).toBeCloseTo(15.833333333333334);
    expect(calculateMovingAverage(candles, "WMA", 5)).toEqual([]);
  });

  it("calculates volume-weighted, Wilder, and Hull moving averages", () => {
    expect(calculateMovingAverage(candles, "VWMA", 2).map(({ value }) => value)).toEqual([
      11,
      16.75,
    ]);
    expect(calculateMovingAverage(candles, "RMA", 2).map(({ value }) => value)).toEqual([
      11.5,
      14.75,
    ]);

    const extended = [
      ...candles,
      { time: 180, open: 18, high: 18, low: 16, close: 16, volume: 4 },
      { time: 240, open: 16, high: 20, low: 16, close: 20, volume: 5 },
    ];
    const hma = calculateMovingAverage(extended, "HMA", 3);
    expect(hma).toHaveLength(2);
    expect(hma[0].value).toBeCloseTo(17.5556, 3);
    expect(hma[1].value).toBeCloseTo(19.7222, 3);
  });

  it("calculates Wilder RSI with flat, rising, and falling edge cases", () => {
    const rising = [...candles, { time: 180, open: 18, high: 19, low: 17, close: 19, volume: 1 }];
    expect(calculateRSI(rising, 2)).toEqual([
      { time: 120, value: 100 },
      { time: 180, value: 100 },
    ]);

    const falling = rising.map((candle, index) => ({
      ...candle,
      close: [10, 9, 8, 7][index],
    }));
    expect(calculateRSI(falling, 2).map(({ value }) => value)).toEqual([0, 0]);
    expect(calculateRSI(rising.map((candle) => ({ ...candle, close: 10 })), 2)
      .map(({ value }) => value)).toEqual([50, 50]);
    expect(calculateRSI(rising, 0)).toEqual([]);
  });

  it("calculates population-standard-deviation Bollinger bands", () => {
    const bands = calculateBollingerBands(candles, 2, 2);
    expect(bands).toHaveLength(2);
    expect(bands[0]).toEqual({ time: 60, middle: 11.5, upper: 14.5, lower: 8.5 });
    expect(bands[1]).toEqual({ time: 120, middle: 15.5, upper: 20.5, lower: 10.5 });
    expect(calculateBollingerBands(candles, 0, 2)).toEqual([]);
  });

  it("matches Wilder ATR warm-up and Supertrend trailing-band reversals", () => {
    const trend = calculateSupertrend(candles, 2, 3);
    expect(trend).toEqual([
      { time: 60, value: 26.5, direction: "down" },
      { time: 120, value: 26.5, direction: "down" },
    ]);
    expect(trend.every(({ value }) => Number.isFinite(value))).toBe(true);
    expect(calculateSupertrend(candles, 2, 0)).toEqual([]);

    const reversalCandles: IndicatorCandle[] = [
      { time: 0, open: 9, high: 10, low: 8, close: 9, volume: 1 },
      { time: 60, open: 9, high: 12, low: 8, close: 11, volume: 1 },
      { time: 120, open: 11, high: 13, low: 10, close: 12, volume: 1 },
      { time: 180, open: 12, high: 13, low: 9, close: 9.5, volume: 1 },
      { time: 240, open: 9.5, high: 10, low: 6, close: 6.5, volume: 1 },
    ];
    expect(calculateSupertrend(reversalCandles, 1, 1)).toEqual([
      { time: 0, value: 11, direction: "down" },
      { time: 60, value: 11, direction: "down" },
      { time: 120, value: 8.5, direction: "up" },
      { time: 180, value: 8.5, direction: "up" },
      { time: 240, value: 12, direction: "down" },
    ]);
    expect(calculateSupertrend(reversalCandles.slice(0, 1), 1, 1)).toEqual([
      { time: 0, value: 11, direction: "down" },
    ]);
    expect(calculateSupertrend(reversalCandles.slice(0, 1), 2, 1)).toEqual([]);

    const wideBreakCandles: IndicatorCandle[] = [
      { time: 0, open: 64, high: 65, low: 64, close: 64, volume: 1 },
      { time: 60, open: 73, high: 74, low: 72, close: 73, volume: 1 },
      { time: 120, open: 73, high: 88, low: 64, close: 88, volume: 1 },
      { time: 180, open: 88, high: 97, low: 85, close: 97, volume: 1 },
    ];
    const wideBreakTrend = calculateSupertrend(wideBreakCandles, 3, 1);
    expect(wideBreakTrend.map(({ direction }) => direction)).toEqual(["down", "down"]);
    expect(wideBreakTrend[1].value).toBeCloseTo(102.7778, 3);
  });

  it("confirms UTC opening range levels only after the configured range has closed", () => {
    const sessionCandles: IndicatorCandle[] = [
      { time: 0, open: 9, high: 12, low: 8, close: 10, volume: 1 },
      { time: 300, open: 10, high: 15, low: 9, close: 13, volume: 1 },
      { time: 600, open: 13, high: 14, low: 11, close: 12, volume: 1 },
      { time: 900, open: 12, high: 16, low: 12, close: 15, volume: 1 },
      { time: 86_400, open: 15, high: 17, low: 14, close: 16, volume: 1 },
    ];
    expect(calculateOpeningRange(sessionCandles, 15)).toEqual([
      { time: 900, rangeStart: 0, high: 15, low: 8 },
    ]);
    expect(calculateOpeningRange(sessionCandles.slice(1, 4), 15)).toEqual([]);
    expect(calculateOpeningRange([sessionCandles[0], sessionCandles[1], sessionCandles[3]], 15))
      .toEqual([]);
    expect(calculateOpeningRange(sessionCandles, 0)).toEqual([]);
  });

  it("aggregates FRVP levels inclusively and accepts reversed endpoints", () => {
    const bars: FootprintBar[] = [
      {
        time: 60,
        buy: 4,
        sell: 2,
        delta: 2,
        levels: [{ price: 100, buy: 4, sell: 0 }, { price: 101, buy: 0, sell: 2 }],
      },
      {
        time: 120,
        buy: 3,
        sell: 1,
        delta: 2,
        levels: [{ price: 100, buy: 1, sell: 1 }, { price: 102, buy: 2, sell: 0 }],
      },
      {
        time: 180,
        buy: 9,
        sell: 0,
        delta: 9,
        levels: [{ price: 100, buy: 9, sell: 0 }],
      },
    ];

    expect(calculateFixedRangeVolumeProfile(bars, 120, 60).levels).toEqual([
      { price: 100, buy: 5, sell: 1, volume: 6, delta: 4 },
      { price: 101, buy: 0, sell: 2, volume: 2, delta: -2 },
      { price: 102, buy: 2, sell: 0, volume: 2, delta: 2 },
    ]);
  });

  it("fills missing trade levels from candle volume and marks the profile estimated", () => {
    const profile = calculateFixedRangeVolumeProfile([], 60, 60, [candles[1]]);

    expect(profile.estimated).toBe(true);
    expect(profile.levels.reduce((total, level) => total + level.volume, 0)).toBeCloseTo(1);
  });

  it("calculates POC, value area, and local high/low volume nodes", () => {
    const profile = [10, 30, 5, 20, 10].map((volume, index) => ({
      price: 10 + index,
      buy: volume,
      sell: 0,
      volume,
      delta: volume,
    }));
    const levels = calculateVolumeProfileLevels(profile);

    expect(levels && {
      poc: levels.poc.price,
      vah: levels.vah.price,
      val: levels.val.price,
      hvn: levels.highVolumeNodes.map((level) => level.price),
      lvn: levels.lowVolumeNodes.map((level) => level.price),
    }).toEqual({ poc: 11, vah: 13, val: 10, hvn: [11, 13], lvn: [12] });
  });

  it("keeps the profile window centered around the current price", () => {
    const profile = Array.from({ length: 10 }, (_, price) => ({
      price,
      buy: 1,
      sell: 0,
      volume: 1,
      delta: 1,
    }));

    expect(selectVolumeProfileWindow(profile, 8, 5).map((level) => level.price)).toEqual([
      9, 8, 7, 6, 5,
    ]);
  });

  it("uses UTC period boundaries and keeps untested POCs naked", () => {
    const time = Date.UTC(2025, 3, 9, 12) / 1000;
    expect(getUtcPeriodBounds(time, "week")).toEqual({
      start: Date.UTC(2025, 3, 7) / 1000,
      end: Date.UTC(2025, 3, 14) / 1000 - 1,
    });
    expect(getUtcPeriodBounds(time, "month")).toEqual({
      start: Date.UTC(2025, 3, 1) / 1000,
      end: Date.UTC(2025, 4, 1) / 1000 - 1,
    });
    expect(findNakedPocLevels(
      [{ price: 100, endTime: 10 }, { price: 102, endTime: 10 }],
      [{ ...candles[1], time: 11, low: 99, high: 101 }],
    )).toEqual([102]);
  });

  it("keeps candle-estimated profiles usable for sub-dollar symbols", () => {
    const profile = calculateFixedRangeVolumeProfile([], 60, 60, [{
      time: 60,
      open: 0.1,
      high: 0.16,
      low: 0.09,
      close: 0.14,
      volume: 10,
    }]);

    expect(profile.estimated).toBe(true);
    expect(profile.levels.length).toBeGreaterThan(1);
    expect(profile.levels.every((level) => level.price > 0)).toBe(true);
    expect(profile.levels.reduce((total, level) => total + level.volume, 0)).toBeCloseTo(10);
  });
});
