import { describe, expect, it } from "vitest";
import { checkProjectStatus } from "./project-rules";

const figures = (estimatedCost: string | null, allocated: string) => ({ estimatedCost, allocated });

describe("checkProjectStatus", () => {
  it("lets a project be planned or cancelled with nothing at all", () => {
    for (const status of ["planned", "cancelled"] as const) {
      expect(checkProjectStatus(status, figures(null, "0.00"))).toEqual({ ok: true, shortfall: null });
    }
  });

  it("in progress needs at least one allocation, with or without an estimate", () => {
    expect(checkProjectStatus("in_progress", figures("1000.00", "0.00"))).toMatchObject({ ok: false, field: "status" });
    expect(checkProjectStatus("in_progress", figures(null, "0.01"))).toEqual({ ok: true, shortfall: null });
  });

  it("funded needs an estimate, and allocations that reach it exactly or more", () => {
    expect(checkProjectStatus("funded", figures(null, "5000.00"))).toMatchObject({ ok: false, field: "estimatedCost" });
    expect(checkProjectStatus("funded", figures("0.00", "5000.00"))).toMatchObject({ ok: false, field: "estimatedCost" });
    expect(checkProjectStatus("funded", figures("1000.00", "999.99"))).toMatchObject({ ok: false, field: "status" });
    expect(checkProjectStatus("funded", figures("1000.00", "1000.00"))).toEqual({ ok: true, shortfall: null });
    expect(checkProjectStatus("funded", figures("1000", "1500.5"))).toEqual({ ok: true, shortfall: null });
  });

  it("completed needs an estimate and some allocation; a gap is allowed and reported as a shortfall", () => {
    expect(checkProjectStatus("completed", figures(null, "500.00"))).toMatchObject({ ok: false, field: "estimatedCost" });
    expect(checkProjectStatus("completed", figures("1000.00", "0.00"))).toMatchObject({ ok: false, field: "status" });
    expect(checkProjectStatus("completed", figures("1000.00", "600.00"))).toEqual({ ok: true, shortfall: "400.00" });
    expect(checkProjectStatus("completed", figures("1000.00", "999.99"))).toEqual({ ok: true, shortfall: "0.01" });
    expect(checkProjectStatus("completed", figures("1000.00", "1000.00"))).toEqual({ ok: true, shortfall: null });
  });

  it("compares amounts exactly, also where floating point would not", () => {
    // 0.1 + 0.2 style traps and amounts beyond what a double holds exactly.
    expect(checkProjectStatus("funded", figures("0.30", "0.30"))).toEqual({ ok: true, shortfall: null });
    expect(checkProjectStatus("completed", figures("999999999999.99", "999999999999.98"))).toEqual({ ok: true, shortfall: "0.01" });
  });
});
