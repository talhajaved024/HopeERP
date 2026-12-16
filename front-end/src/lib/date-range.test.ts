import { describe, expect, it } from "vitest";
import { ANY_DATE, currentMonthRange, dateParam, resolveDateRange } from "@/lib/date-range";

const at = (iso: string) => new Date(iso);

describe("currentMonthRange", () => {
  it("is the first and last day of the month", () => {
    expect(currentMonthRange(at("2026-11-29T10:00:00Z"))).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(currentMonthRange(at("2026-12-15T10:00:00Z"))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("knows February, in leap years too", () => {
    expect(currentMonthRange(at("2027-02-10T10:00:00Z")).to).toBe("2027-02-28");
    expect(currentMonthRange(at("2028-02-10T10:00:00Z")).to).toBe("2028-02-29");
  });

  it("takes the month in the portal's time zone (Asia/Karachi, UTC+5), not the machine's", () => {
    // 30 Nov 20:00 UTC is already 1 Dec 01:00 in Karachi.
    expect(currentMonthRange(at("2026-11-30T20:00:00Z"))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(currentMonthRange(at("2026-11-30T18:59:00Z")).from).toBe("2026-11-01");
    // The year turns over the same way.
    expect(currentMonthRange(at("2026-12-31T19:30:00Z"))).toEqual({ from: "2027-01-01", to: "2027-01-31" });
  });
});

describe("resolveDateRange", () => {
  const now = at("2026-11-29T10:00:00Z");

  it("shows the current month when the URL has no dates", () => {
    expect(resolveDateRange("", "", { now })).toEqual({ from: "2026-11-01", to: "2026-11-30", isDefault: true });
  });

  it("keeps the dates the user chose", () => {
    expect(resolveDateRange("2026-01-01", "2026-03-31", { now })).toEqual({
      from: "2026-01-01",
      to: "2026-03-31",
      isDefault: false,
    });
  });

  it("defaults each side on its own", () => {
    expect(resolveDateRange("2026-01-01", "", { now })).toEqual({ from: "2026-01-01", to: "2026-11-30", isDefault: false });
  });

  it("treats an emptied field as no limit on that side", () => {
    expect(resolveDateRange(ANY_DATE, ANY_DATE, { now })).toEqual({ from: "", to: "", isDefault: false });
    expect(resolveDateRange(ANY_DATE, "", { now })).toEqual({ from: "", to: "2026-11-30", isDefault: false });
  });

  it("falls back to the month for unreadable values", () => {
    expect(resolveDateRange("yesterday", "31/12/2026", { now }).isDefault).toBe(true);
  });

  it("has no default when asked for none", () => {
    expect(resolveDateRange("", "", { now, defaults: false })).toEqual({ from: "", to: "", isDefault: true });
    expect(resolveDateRange("2026-01-01", "", { now, defaults: false }).from).toBe("2026-01-01");
  });
});

describe("dateParam", () => {
  it("keeps the URL clean for the default, and marks an emptied field", () => {
    expect(dateParam("2026-11-01", "2026-11-01")).toBeNull();
    expect(dateParam("2026-10-01", "2026-11-01")).toBe("2026-10-01");
    expect(dateParam("", "2026-11-01")).toBe(ANY_DATE);
    expect(dateParam("", "")).toBeNull();
  });
});
