import { describe, expect, it } from "vitest";
import { computeFunding } from "@/features/projects/funding";

describe("computeFunding", () => {
  it("has no percentage without an estimate", () => {
    expect(computeFunding("500.00", null)).toEqual({
      percent: 0,
      hasEstimate: false,
      fullyFunded: false,
      overFunded: false,
    });
  });

  it("computes the covered share exactly", () => {
    expect(computeFunding("60000.00", "150000.00")).toMatchObject({ percent: 40, fullyFunded: false });
    expect(computeFunding("0.10", "0.30")).toMatchObject({ percent: 33.3 });
    expect(computeFunding("0.00", "1000.00")).toMatchObject({ percent: 0, fullyFunded: false });
  });

  it("flags fully funded and over-funded projects and caps the bar at 100", () => {
    expect(computeFunding("1000.00", "1000.00")).toMatchObject({ percent: 100, fullyFunded: true, overFunded: false });
    expect(computeFunding("1000.01", "1000.00")).toMatchObject({ percent: 100, fullyFunded: true, overFunded: true });
  });

  it("treats a zero estimate as covered", () => {
    expect(computeFunding("0.00", "0.00")).toMatchObject({ percent: 0, fullyFunded: true, overFunded: false });
    expect(computeFunding("5.00", "0.00")).toMatchObject({ percent: 100, overFunded: true });
  });
});
