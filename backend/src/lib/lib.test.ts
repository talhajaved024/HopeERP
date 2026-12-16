import { describe, expect, it } from "vitest";
import {
  decryptField,
  encryptField,
  hashPassword,
  signValue,
  unsignValue,
  verifyPassword,
} from "./crypto";
import { toIso } from "./dates";
import { maskEmail, maskPhone } from "./logger";
import { isLessThan, subtractMoney } from "./money";
import { decodeCursor, encodeCursor, toPage } from "./pagination";
import { HttpProblem, problemFromPgError } from "./problem";

describe("dates", () => {
  it("converts PostgreSQL timestamptz text to ISO-8601", () => {
    expect(toIso("2026-08-03 10:15:00.123456+00")).toBe("2026-08-03T10:15:00.123Z");
    expect(toIso("2026-08-03 15:15:00+05")).toBe("2026-08-03T10:15:00.000Z");
    expect(toIso("2026-08-03 15:45:00+05:30")).toBe("2026-08-03T10:15:00.000Z");
    expect(toIso("2026-08-03T10:15:00.000Z")).toBe("2026-08-03T10:15:00.000Z");
  });

  it("throws on garbage rather than emitting Invalid Date", () => {
    expect(() => toIso("not a date")).toThrow();
  });
});

describe("money", () => {
  it("does exact decimal arithmetic", () => {
    expect(subtractMoney("100000.00", "40000.00")).toBe("60000.00");
    expect(subtractMoney("0.30", "0.10")).toBe("0.20"); // 0.3 - 0.1 !== 0.2 in floats
    expect(subtractMoney("999999999999.99", "0.01")).toBe("999999999999.98");
    expect(isLessThan("599.99", "600.00")).toBe(true);
    expect(isLessThan("600", "600.00")).toBe(false);
  });
});

describe("crypto", () => {
  it("hashes passwords with argon2id and verifies them", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    expect(await verifyPassword(hash, "correct horse battery staple")).toBe(true);
    expect(await verifyPassword(hash, "correct horse battery stapl")).toBe(false);
    expect(await verifyPassword("not-a-hash", "x")).toBe(false);
  });

  it("encrypts fields with a random IV and detects tampering", () => {
    const a = encryptField("JBSWY3DPEHPK3PXP");
    const b = encryptField("JBSWY3DPEHPK3PXP");
    expect(a.equals(b)).toBe(false);
    expect(decryptField(a)).toBe("JBSWY3DPEHPK3PXP");
    const tampered = Buffer.from(a);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    expect(() => decryptField(tampered)).toThrow();
  });

  it("signed values are bound to their purpose", () => {
    const signed = signValue("csrf", "abc");
    expect(unsignValue("csrf", signed)).toBe("abc");
    expect(unsignValue("cursor", signed)).toBeUndefined();
    expect(unsignValue("csrf", `${signed}x`)).toBeUndefined();
    expect(unsignValue("csrf", "abc")).toBeUndefined();
  });
});

describe("pagination", () => {
  it("round-trips cursors and rejects tampered or cross-resource ones", () => {
    const cursor = encodeCursor("donors", ["2026-08-03 10:15:00.123456+00", "id-1"]);
    expect(decodeCursor("donors", cursor)).toEqual(["2026-08-03 10:15:00.123456+00", "id-1"]);
    expect(decodeCursor("donors", undefined)).toBeUndefined();
    expect(() => decodeCursor("donations", cursor)).toThrow(HttpProblem);
    expect(() => decodeCursor("donors", `A${cursor}`)).toThrow(HttpProblem);
  });

  it("returns a next cursor only when another row exists", () => {
    const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const page = toPage(rows, 2, "t", (r) => ["k", r.id], (r) => r.id);
    expect(page.data).toEqual(["a", "b"]);
    expect(decodeCursor("t", page.nextCursor ?? undefined)).toEqual(["k", "b"]);
    expect(toPage(rows, 3, "t", (r) => ["k", r.id], (r) => r.id).nextCursor).toBeNull();
    expect(toPage([], 3, "t", () => ["k", "x"], (r) => r).nextCursor).toBeNull();
  });
});

describe("PostgreSQL error mapping", () => {
  const pgError = (code: string, message: string, constraint?: string) =>
    Object.assign(new Error(message), { code, constraint });

  it("maps trigger check_violations to their slugs (also through Drizzle's wrapper)", () => {
    const payment = pgError("23514", "Payments (100001.00) exceed donation amount (100000.00)");
    const wrapped = new Error("Failed query: insert into ...", { cause: payment });
    expect(problemFromPgError(wrapped)).toMatchObject({ status: 422, slug: "payment-exceeds-donation" });

    const allocation = pgError("23514", "Allocated 1000.01 exceeds donation amount 1000.00");
    expect(problemFromPgError(allocation)).toMatchObject({
      status: 422,
      slug: "allocation-exceeds-donation",
    });
  });

  it("keeps other constraint details generic", () => {
    const other = pgError("23514", 'new row violates check constraint "donors_phone_check"');
    const problem = problemFromPgError(other);
    expect(problem).toMatchObject({ status: 422, slug: "constraint-violated" });
    expect(problem?.detail).not.toContain("donors_phone_check");
  });

  it("maps unique and foreign-key violations to 409", () => {
    expect(problemFromPgError(pgError("23505", "dup", "donors_email_uq"))).toMatchObject({
      status: 409,
      slug: "conflict",
      errors: [{ path: "email", message: "A donor with this email already exists" }],
    });
    expect(problemFromPgError(pgError("23503", "fk"))).toMatchObject({ status: 409, slug: "in-use" });
  });

  it("leaves everything else to the 500 path", () => {
    expect(problemFromPgError(pgError("42P01", "relation does not exist"))).toBeUndefined();
    expect(problemFromPgError(new Error("plain"))).toBeUndefined();
  });
});

describe("log masking", () => {
  it("masks emails and phone numbers", () => {
    expect(maskEmail("ayesha@example.org")).toBe("a***@example.org");
    expect(maskPhone("+92 300 1234567")).toBe("***4567");
  });
});
