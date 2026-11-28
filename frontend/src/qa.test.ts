import { describe, expect, it } from "vitest";
import { formatNumber } from "./App";


describe("AXEN number formatting", () => {
  it("formats finite values with bounded precision", () => {
    expect(formatNumber("60752.123456", 4)).toMatch(/60,?752\.1235/);
  });

  it("returns a neutral fallback for invalid values", () => {
    expect(formatNumber("not-a-number")).toBe("-");
  });
});
