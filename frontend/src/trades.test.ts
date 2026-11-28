import { describe, expect, it } from "vitest";
import {
  aggregateTradeCandles,
  mergeTradeHistory,
  volumeBubbleRadius,
  type TradePrint,
} from "./trades";

function trade(
  id: number,
  timestamp_ms: number,
  price: string,
  quantity: string,
): TradePrint {
  return {
    id,
    timestamp: new Date(timestamp_ms).toISOString(),
    timestamp_ms,
    price,
    quantity,
    buyer_aggressor: id % 2 === 0,
  };
}

describe("aggregateTradeCandles", () => {
  it("builds ordered OHLCV bars for second-based intervals", () => {
    const candles = aggregateTradeCandles([
      trade(3, 5_500, "103", "2"),
      trade(1, 100, "100", "1"),
      trade(2, 900, "102", "3"),
      trade(4, 6_000, "101", "4"),
    ], 5);

    expect(candles).toEqual([
      {
        time: 0,
        open: 100,
        high: 102,
        low: 100,
        close: 102,
        volume: 4,
        quote_volume: "406",
        trade_count: 2,
      },
      {
        time: 5,
        open: 103,
        high: 103,
        low: 101,
        close: 101,
        volume: 6,
        quote_volume: "610",
        trade_count: 2,
      },
    ]);
  });

  it("rejects invalid interval sizes", () => {
    expect(() => aggregateTradeCandles([], 0)).toThrow(RangeError);
  });
});

describe("mergeTradeHistory", () => {
  it("deduplicates trades and retains chronological order", () => {
    const first = trade(1, 2_000, "100", "1");
    const second = trade(2, 1_000, "99", "2");

    expect(mergeTradeHistory([first], [second, first])).toEqual([second, first]);
  });

  it("sizes notional-volume bubbles proportionally", () => {
    expect(volumeBubbleRadius(100, 100)).toBeGreaterThan(volumeBubbleRadius(25, 100));
    expect(volumeBubbleRadius(0, 100)).toBe(0);
  });
});
