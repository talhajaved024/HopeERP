import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatDateTime,
  formatMoney,
  initials,
  parseMoney,
  subtractMoney,
  todayIsoDate,
  toMoneyString,
} from "@/lib/format";

describe("formatMoney", () => {
  it("formats decimal strings with grouping, two decimals and the currency code", () => {
    expect(formatMoney("150000.00", "PKR")).toBe("PKR 150,000.00");
    expect(formatMoney("1500", "USD")).toBe("USD 1,500.00");
    expect(formatMoney("0.5", "PKR")).toBe("PKR 0.50");
  });

  it("is exact for amounts a JS float cannot represent", () => {
    // 999999999999.99 has more significant digits than a double can hold exactly once grouped/rounded naively.
    expect(formatMoney("999999999999.99", "PKR")).toBe("PKR 999,999,999,999.99");
    expect(formatMoney("0.10", "PKR")).toBe("PKR 0.10");
  });

  it("supports negative values (e.g. an over-entered remaining amount)", () => {
    expect(formatMoney("-250.00", "PKR")).toBe("-PKR 250.00");
  });

  it("returns a placeholder for anything that is not a plain decimal string", () => {
    expect(formatMoney(null, "PKR")).toBe("—");
    expect(formatMoney(undefined, "PKR")).toBe("—");
    expect(formatMoney("", "PKR")).toBe("—");
    expect(formatMoney("abc", "PKR")).toBe("—");
    expect(formatMoney("1e5", "PKR")).toBe("—");
  });

  it("does not throw on an unknown currency code", () => {
    expect(formatMoney("10.00", "??")).toBe("?? 10.00");
  });
});

describe("money arithmetic", () => {
  it("parses only plain decimals", () => {
    expect(parseMoney("1500.50")?.toFixed(2)).toBe("1500.50");
    expect(parseMoney(" 20 ")?.toFixed(2)).toBe("20.00");
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("-5")).toBeNull();
    expect(parseMoney("1,000")).toBeNull();
    expect(parseMoney(undefined)).toBeNull();
  });

  it("subtracts without float drift", () => {
    expect(subtractMoney("0.30", "0.10")).toBe("0.20");
    expect(subtractMoney("150000.00", "49999.99")).toBe("100000.01");
    expect(subtractMoney("10.00", "25.00")).toBe("-15.00");
  });

  it("serialises decimals with two places", () => {
    const value = parseMoney("12.5");
    expect(value && toMoneyString(value)).toBe("12.50");
  });
});

describe("formatDate", () => {
  it("formats calendar dates without shifting the day", () => {
    expect(formatDate("2026-11-24")).toBe("24 Nov 2026");
    expect(formatDate("2026-01-01")).toBe("01 Jan 2026");
    expect(formatDate("2024-02-29")).toBe("29 Feb 2024");
  });

  it("formats ISO timestamps in the display time zone", () => {
    // 20:30 UTC is already the next day in Asia/Karachi (UTC+5).
    expect(formatDate("2026-11-24T20:30:00.000Z")).toBe("25 Nov 2026");
    expect(formatDateTime("2026-11-24T09:05:00.000Z")).toBe("24 Nov 2026, 14:05");
  });

  it("returns a placeholder for missing or invalid input", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate("")).toBe("—");
    expect(formatDate("not-a-date")).toBe("—");
    expect(formatDate("2026-02-31")).toBe("—");
    expect(formatDateTime(undefined)).toBe("—");
  });
});

describe("small helpers", () => {
  it("builds a local YYYY-MM-DD for date inputs", () => {
    expect(todayIsoDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("derives initials", () => {
    expect(initials("Ayesha Khan")).toBe("AK");
    expect(initials("  madonna ")).toBe("M");
    expect(initials("Syed Ali Raza Shah")).toBe("SS");
    expect(initials("")).toBe("?");
  });
});

describe("formatRelativeTime", () => {
  const now = Date.parse("2026-11-26T12:00:00Z");
  const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString();

  it("words recent times relative to now", async () => {
    const { formatRelativeTime } = await import("./format");
    expect(formatRelativeTime(ago(10), now)).toBe("just now");
    expect(formatRelativeTime(ago(5 * 60), now)).toBe("5 min. ago");
    expect(formatRelativeTime(ago(3 * 3600), now)).toBe("3 hr. ago");
    expect(formatRelativeTime(ago(26 * 3600), now)).toBe("yesterday");
    expect(formatRelativeTime(ago(3 * 86400), now)).toBe("3 days ago");
    expect(formatRelativeTime(ago(14 * 86400), now)).toBe("2 wk. ago");
  });

  it("falls back to the date for old times, and a placeholder for nonsense", async () => {
    const { formatDate, formatRelativeTime } = await import("./format");
    expect(formatRelativeTime(ago(60 * 86400), now)).toBe(formatDate(ago(60 * 86400)));
    expect(formatRelativeTime("not a date", now)).toBe("—");
  });
});
