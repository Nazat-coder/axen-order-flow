import { describe, expect, it } from "vitest";
import {
  aggregateFootprintBars,
  analyzeFootprintBarSignals,
  analyzeFootprintRows,
  calculateDeltaPercentage,
} from "./footprint";

describe("aggregateFootprintBars", () => {
  it("combines minute levels into the selected chart interval", () => {
    const bars = aggregateFootprintBars([
      {
        timestamp_ms: 60_000,
        buy: "3",
        sell: "1",
        levels: [{ price: "100", buy: "3", sell: "1" }],
      },
      {
        timestamp_ms: 120_000,
        buy: "2",
        sell: "4",
        levels: [
          { price: "100", buy: "1", sell: "2" },
          { price: "101", buy: "1", sell: "2" },
        ],
      },
    ], "3m");

    expect(bars).toEqual([{
      time: 0,
      buy: 5,
      sell: 5,
      delta: 0,
      levels: [
        { price: 100, buy: 4, sell: 3 },
        { price: 101, buy: 1, sell: 2 },
      ],
    }]);
  });

  it("finds diagonal and stacked imbalances plus the bar POC", () => {
    const analysis = analyzeFootprintRows([
      { row: 0, buy: 0, sell: 5 },
      { row: 1, buy: 20, sell: 0 },
      { row: 2, buy: 30, sell: 0 },
      { row: 3, buy: 40, sell: 0 },
      { row: 4, buy: 0, sell: 10 },
    ]);

    expect(analysis.map(({ imbalance, stacked, poc }) => ({ imbalance, stacked, poc }))).toEqual([
      { imbalance: null, stacked: false, poc: false },
      { imbalance: "buy", stacked: true, poc: false },
      { imbalance: "buy", stacked: true, poc: false },
      { imbalance: "buy", stacked: true, poc: true },
      { imbalance: null, stacked: false, poc: false },
    ]);
  });

  it("supports horizontal imbalance comparisons independently of diagonal mode", () => {
    const rows = [
      { row: 0, buy: 9, sell: 3 },
      { row: 1, buy: 10, sell: 1 },
    ];

    expect(analyzeFootprintRows(rows, 3, 1, 3, "diagonal")[0].imbalance).toBeNull();
    expect(analyzeFootprintRows(rows, 3, 1, 3, "horizontal")[0].imbalance).toBe("buy");
  });

  it("calculates delta percentage and flags footprint signal candidates", () => {
    expect(calculateDeltaPercentage({ buy: 15, sell: 5, delta: 10 })).toBe(50);
    expect(calculateDeltaPercentage({ buy: 0, sell: 0, delta: 0 })).toBe(0);

    const absorptionBar = {
      time: 0,
      buy: 12,
      sell: 4,
      delta: 8,
      levels: [
        { price: 100, buy: 3, sell: 1 },
        { price: 101, buy: 9, sell: 3 },
      ],
    };
    expect(analyzeFootprintBarSignals(absorptionBar, { open: 101, close: 100 }).absorption)
      .toBe("buy");

    const auctionBar = {
      time: 0,
      buy: 12,
      sell: 12,
      delta: 0,
      levels: [
        { price: 100, buy: 1, sell: 2 },
        { price: 101, buy: 9, sell: 9 },
        { price: 102, buy: 2, sell: 1 },
      ],
    };
    expect(analyzeFootprintBarSignals(auctionBar, { open: 100, close: 102 })).toEqual({
      absorption: null,
      buyersExhausted: true,
      sellersExhausted: true,
      unfinishedHigh: true,
      unfinishedLow: true,
    });
  });
});
