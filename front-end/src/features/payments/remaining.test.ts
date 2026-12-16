import { describe, expect, it } from "vitest";
import { computeRemaining } from "@/features/payments/remaining";

describe("computeRemaining", () => {
  it("is amount − amountPaid − entered", () => {
    const state = computeRemaining("150000.00", "50000.00", "25000");
    expect(state.outstanding).toBe("100000.00");
    expect(state.remaining).toBe("75000.00");
    expect(state.exceeds).toBe(false);
    expect(state.settles).toBe(false);
    expect(state.validEntry).toBe(true);
  });

  it("uses decimal arithmetic (0.30 − 0.10 − 0.20 is exactly zero)", () => {
    const state = computeRemaining("0.30", "0.10", "0.20");
    expect(state.remaining).toBe("0.00");
    expect(state.settles).toBe(true);
    expect(state.exceeds).toBe(false);
  });

  it("flags an entry one cent over the outstanding balance", () => {
    const state = computeRemaining("1000.00", "999.99", "0.02");
    expect(state.remaining).toBe("-0.01");
    expect(state.exceeds).toBe(true);
    expect(state.settles).toBe(false);
  });

  it("handles the largest numeric(14,2) values exactly", () => {
    const state = computeRemaining("999999999999.99", "0.00", "999999999999.98");
    expect(state.remaining).toBe("0.01");
    expect(state.exceeds).toBe(false);
  });

  it.each(["", "abc", "-5", "0", "0.00", "1,000", "12.345", "1e3"])(
    "treats %j as no usable entry",
    (entered) => {
      const state = computeRemaining("500.00", "100.00", entered);
      expect(state.validEntry).toBe(false);
      expect(state.remaining).toBe("400.00");
      expect(state.exceeds).toBe(false);
      expect(state.entryPercent).toBe(0);
    },
  );

  it("reports meter percentages, clamped to 100 in total", () => {
    expect(computeRemaining("200.00", "50.00", "50")).toMatchObject({ paidPercent: 25, entryPercent: 25 });
    expect(computeRemaining("200.00", "150.00", "500")).toMatchObject({ paidPercent: 75, entryPercent: 25, exceeds: true });
    expect(computeRemaining("200.00", "200.00", "")).toMatchObject({ paidPercent: 100, entryPercent: 0 });
  });
});
