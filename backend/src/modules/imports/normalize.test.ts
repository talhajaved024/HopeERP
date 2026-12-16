import { describe, expect, it } from "vitest";
import { CsvError, parseCsv } from "../../lib/csv";
import {
  analyseRow,
  mapHeaders,
  parseAmount,
  parseCountry,
  parseDate,
  parseMethod,
  parsePhone,
  type RawRow,
} from "./normalize";

/** The payment methods seeded by migration 0007 (in production they come from app.payment_methods). */
const METHODS = [
  { code: "bank_transfer", label: "Bank transfer" },
  { code: "card", label: "Card" },
  { code: "cash", label: "Cash" },
  { code: "cheque", label: "Cheque" },
  { code: "online_gateway", label: "Online gateway" },
  { code: "other", label: "Other" },
];

describe("parseCsv", () => {
  it("reads quoted cells, doubled quotes, embedded commas and line breaks", () => {
    const csv = 'name,note\r\n"Khan, Ali","said ""hi""\nthen left"\r\nplain,value\n';
    expect(parseCsv(csv)).toEqual([
      ["name", "note"],
      ["Khan, Ali", 'said "hi"\nthen left'],
      ["plain", "value"],
    ]);
  });

  it("skips a byte-order mark and blank lines, keeps empty cells", () => {
    expect(parseCsv("﻿a,b\n\n1,\n,,\n,2")).toEqual([
      ["a", "b"],
      ["1", ""],
      ["", "2"],
    ]);
  });

  it("rejects a file that ends inside a quoted cell", () => {
    expect(() => parseCsv('a\n"unterminated')).toThrow(CsvError);
  });
});

describe("mapHeaders", () => {
  it("matches names loosely and through aliases, ignoring unknown and repeated columns", () => {
    const { columns, missing } = mapHeaders([" Donor Name ", "E-mail Address", "Mobile", "DATE", "Amount", "Paid", "Colour", "amount"]);
    expect(columns).toEqual(["donor_name", null, "phone", "donation_date", "amount", "payment_amount", null, null]);
    expect(missing).toEqual([]);
  });

  it("reports the required columns that are missing", () => {
    expect(mapHeaders(["email", "city"]).missing).toEqual(["Donor name", "Donation date", "Amount"]);
  });
});

describe("field parsers", () => {
  it("parseDate reads ISO, day-first numeric and named-month dates", () => {
    expect(parseDate("2026-08-03")).toBe("2026-08-03");
    expect(parseDate("03/08/2026")).toBe("2026-08-03");
    expect(parseDate("3-8-2026")).toBe("2026-08-03");
    expect(parseDate("3.8.26")).toBe("2026-08-03");
    expect(parseDate("3 Aug 2026")).toBe("2026-08-03");
    expect(parseDate("03-August-2026")).toBe("2026-08-03");
  });

  it("parseDate rejects impossible dates instead of guessing month-first", () => {
    expect(parseDate("13/25/2026")).toBeNull();
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("2026-13-01")).toBeNull();
    expect(parseDate("yesterday")).toBeNull();
    expect(parseDate("")).toBeNull();
  });

  it("parseAmount strips separators and currency marks; needs a positive amount", () => {
    expect(parseAmount("150000")).toBe("150000.00");
    expect(parseAmount("1,50,000")).toBe("150000.00");
    expect(parseAmount("Rs. 150,000.5")).toBe("150000.50");
    expect(parseAmount("PKR 2,500/-")).toBe("2500.00");
    expect(parseAmount("$99.99")).toBe("99.99");
    for (const bad of ["0", "0.00", "-5", "abc", "1.234", "12 apples", ""]) expect(parseAmount(bad), bad).toBeNull();
  });

  it("parseCountry accepts codes and common names", () => {
    expect(parseCountry("pk")).toBe("PK");
    expect(parseCountry("Pakistan")).toBe("PK");
    expect(parseCountry("U.K.")).toBe("GB");
    expect(parseCountry("Atlantis")).toBeNull();
  });

  it("parsePhone tidies numbers and adds +92 to local Pakistani mobiles only", () => {
    expect(parsePhone("0300-1234567", null)).toBe("+92 300 1234567");
    expect(parsePhone("03001234567", "PK")).toBe("+92 300 1234567");
    expect(parsePhone("03001234567", "GB")).toBe("03001234567");
    expect(parsePhone("0092 300 1234567", null)).toBe("+92 300 1234567");
    expect(parsePhone("+44 (20) 7946-0958", "GB")).toBe("+44 (20) 7946-0958");
    expect(parsePhone("call me", null)).toBeNull();
    expect(parsePhone("12", null)).toBeNull();
  });

  it("parseMethod maps everyday wording, defaulting to other", () => {
    expect(parseMethod("Bank Transfer", METHODS)).toBe("bank_transfer");
    expect(parseMethod("IBFT", METHODS)).toBe("bank_transfer");
    expect(parseMethod("Cheque", METHODS)).toBe("cheque");
    expect(parseMethod("check", METHODS)).toBe("cheque");
    expect(parseMethod("EasyPaisa", METHODS)).toBe("online_gateway");
    expect(parseMethod("", METHODS)).toBe("other");
  });
});

describe("analyseRow", () => {
  const today = "2026-11-25";
  const row = (overrides: Partial<RawRow> = {}): RawRow => ({
    donor_name: "  Ali   Khan ", email: "", phone: "", city: "", country: "", donation_date: "03/08/2026",
    amount: "100,000", currency: "", purpose: "", payment_method: "", payment_amount: "", payment_date: "",
    transaction_ref: "", ...overrides,
  });

  it("normalises a full row", () => {
    const result = analyseRow(
      row({
        email: " ALI@Example.ORG ", phone: "0300 1234567", city: " Lahore ", country: "Pakistan", currency: "usd",
        purpose: "Winter  relief", payment_method: "bank", payment_amount: "40,000", transaction_ref: " FT123 ",
      }),
      today,
      METHODS,
    );
    expect(result).toEqual({
      ok: true,
      warnings: 0,
      donorKey: "email:ali@example.org",
      row: {
        donor: { fullName: "Ali Khan", email: "ali@example.org", phone: "+92 300 1234567", city: "Lahore", country: "PK" },
        donation: { donationDate: "2026-08-03", amount: "100000.00", currency: "USD", purpose: "Winter relief" },
        payment: { method: "bank_transfer", amount: "40000.00", paymentDate: "2026-08-03", transactionRef: "FT123" },
      },
    });
  });

  it("keys donors without an email by name and phone, and defaults the currency", () => {
    const result = analyseRow(row({ phone: "+92 300 1234567" }), today, METHODS);
    expect(result).toMatchObject({ ok: true, donorKey: "name:ali khan|+92 300 1234567", row: { donation: { currency: "PKR" }, payment: null } });
  });

  it("drops unreadable optional contact details with a warning instead of rejecting", () => {
    const result = analyseRow(row({ phone: "ask reception", country: "Atlantis" }), today, METHODS);
    expect(result).toMatchObject({ ok: true, warnings: 2, row: { donor: { phone: null, country: null } } });
  });

  it("rejects rows whose identity, dates or money cannot be read, saying why", () => {
    const reason = (overrides: Partial<RawRow>) => {
      const result = analyseRow(row(overrides), today, METHODS);
      return result.ok ? "accepted" : result.reason;
    };
    expect(reason({ donor_name: " " })).toBe("Donor name is missing");
    expect(reason({ email: "not-an-email" })).toBe('Email "not-an-email" is not valid');
    expect(reason({ donation_date: "soon" })).toContain("is not a date");
    expect(reason({ donation_date: "26/11/2026" })).toBe("Donation date is in the future");
    expect(reason({ amount: "free" })).toContain("is not a positive amount");
    expect(reason({ currency: "rupees" })).toContain("is not a 3-letter code");
    expect(reason({ payment_amount: "100,000.01" })).toBe("Payment amount is more than the donation amount");
    expect(reason({ payment_amount: "x" })).toContain("Payment amount");
    expect(reason({ payment_amount: "5", payment_date: "32/01/2026" })).toContain("Payment date");
    expect(reason({ payment_method: "cash" })).toBe("Payment details are given without a payment amount");
  });
});
