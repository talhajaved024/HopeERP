import { describe, expect, it } from "vitest";
import { computeSplit, shareOf } from "@/features/allocations/api";

describe("shareOf", () => {
  it("takes an exact share and never rounds up past the total", () => {
    expect(shareOf("100000.00", 60)).toBe("60000.00");
    expect(shareOf("100.00", 100)).toBe("100.00");
    expect(shareOf("0.05", 50)).toBe("0.02");
    expect(shareOf("1000.00", 0)).toBe("0.00");
  });
});

describe("computeSplit", () => {
  it("accepts an amount within the unallocated balance", () => {
    expect(computeSplit("1000.00", "250")).toEqual({ valid: true, exceeds: false, remaining: "750.00", percent: 25 });
    expect(computeSplit("1000.00", "1000.00")).toMatchObject({ valid: true, remaining: "0.00", percent: 100 });
  });

  it("flags an amount over the balance", () => {
    expect(computeSplit("1000.00", "1000.01")).toEqual({ valid: false, exceeds: true, remaining: "0.00", percent: 100 });
  });

  it("rejects zero, blanks and malformed input", () => {
    for (const entered of ["", "0", "0.00", "abc", "1.234", "-5"]) {
      expect(computeSplit("1000.00", entered).valid, entered).toBe(false);
    }
  });
});
