import { describe, expect, it } from "vitest";
import { percentChange } from "@/features/dashboard/trend";

describe("percentChange", () => {
  it("rounds to a whole percent", () => {
    expect(percentChange("112.00", "100.00")).toBe(12);
    expect(percentChange("90.00", "120.00")).toBe(-25);
    expect(percentChange("100.00", "100.00")).toBe(0);
    expect(percentChange("0.00", "50.00")).toBe(-100);
    expect(percentChange("1.00", "3.00")).toBe(-67);
  });

  it("has no answer when last month was zero", () => {
    expect(percentChange("500.00", "0.00")).toBeNull();
    expect(percentChange("0.00", "0")).toBeNull();
  });
});
