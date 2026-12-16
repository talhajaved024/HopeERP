import { describe, expect, it } from "vitest";
import {
  donationCreateSchema,
  donorCreateSchema,
  donorUpdateSchema,
  loginBodySchema,
  mfaCodeSchema,
  moneySchema,
  paginationQuerySchema,
  paymentMethodSchema,
  positiveMoneySchema,
  userRoleSchema,
} from "./index";

describe("money", () => {
  it.each(["0", "1", "1500", "1500.5", "150000.00", "999999999999.99"])("accepts %s", (v) => {
    expect(moneySchema.safeParse(v).success).toBe(true);
  });

  it.each(["", "-1", "1,500", "1.999", "01", "1e5", ".5", "1.", "1000000000000", "abc"])(
    "rejects %s",
    (v) => {
      expect(moneySchema.safeParse(v).success).toBe(false);
    },
  );

  it("never accepts a JS number", () => {
    expect(moneySchema.safeParse(1500).success).toBe(false);
  });

  it("positive money rejects zero in any spelling", () => {
    for (const zero of ["0", "0.0", "0.00"]) {
      expect(positiveMoneySchema.safeParse(zero).success).toBe(false);
    }
    expect(positiveMoneySchema.safeParse("0.01").success).toBe(true);
  });
});

describe("donor schemas", () => {
  it("normalises and treats empty optional strings as not provided", () => {
    const parsed = donorCreateSchema.parse({
      fullName: "  Ali Khan ",
      email: " ALI@Example.ORG ",
      phone: " +92 300 1234567 ",
      city: "",
      country: "pk",
      extra: "stripped",
    });
    expect(parsed).toEqual({ fullName: "Ali Khan", email: "ali@example.org", phone: "+92 300 1234567", country: "PK" });
  });

  it("requires a phone number when a donor is added", () => {
    for (const phone of [undefined, null, "", "   "]) {
      const result = donorCreateSchema.safeParse({ fullName: "Ali Khan", phone });
      expect(result.success, String(phone)).toBe(false);
      expect(result.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual([["phone", "Enter the donor's phone number"]]);
    }
    expect(donorCreateSchema.safeParse({ fullName: "Ali Khan", phone: "abc" }).error?.issues[0]?.message).toBe(
      "Enter a valid phone number",
    );
  });

  it("update: empty string clears, absent leaves untouched, empty object is rejected", () => {
    expect(donorUpdateSchema.parse({ city: "", email: null })).toEqual({ city: null, email: null });
    expect(donorUpdateSchema.safeParse({}).success).toBe(false);
  });

  it("update: the phone number can be changed but not cleared", () => {
    expect(donorUpdateSchema.parse({ phone: "+92 300 7654321" })).toEqual({ phone: "+92 300 7654321" });
    expect(donorUpdateSchema.safeParse({ phone: null }).success).toBe(false);
    expect(donorUpdateSchema.safeParse({ phone: "" }).success).toBe(false);
  });
});

describe("donation schema", () => {
  const base = {
    donorId: "0b0f6a0e-6a57-4c0b-9d43-0e6a2f3c1a11",
    donationDate: "2026-08-03",
    amount: "100000",
  };

  it("defaults the currency to PKR and strips server-owned fields", () => {
    const parsed = donationCreateSchema.parse({ ...base, status: "paid", amountPaid: "5" });
    expect(parsed).toEqual({ ...base, currency: "PKR" });
  });

  it("validates the nested first payment", () => {
    const bad = donationCreateSchema.safeParse({
      ...base,
      payment: { method: "cash", amount: "0", paymentDate: "2026-08-03" },
    });
    expect(bad.success).toBe(false);
  });

  it("rejects impossible dates", () => {
    expect(donationCreateSchema.safeParse({ ...base, donationDate: "2026-02-30" }).success).toBe(
      false,
    );
  });
});

describe("auth schemas", () => {
  it("lower-cases the login email", () => {
    expect(loginBodySchema.parse({ email: "Admin@HopeClub.org", password: "x" }).email).toBe(
      "admin@hopeclub.org",
    );
  });

  it("accepts TOTP and recovery codes only", () => {
    expect(mfaCodeSchema.safeParse("123456").success).toBe(true);
    expect(mfaCodeSchema.safeParse("abcde-fgh23").success).toBe(true);
    expect(mfaCodeSchema.safeParse("12345").success).toBe(false);
    expect(mfaCodeSchema.safeParse("1234567").success).toBe(false);
  });
});

describe("pagination", () => {
  it("defaults to a 20-row grid page and caps at 100", () => {
    expect(paginationQuerySchema.parse({}).limit).toBe(20);
    expect(paginationQuerySchema.parse({ limit: "100" }).limit).toBe(100);
    expect(paginationQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
  });
});

// Roles, their permissions and payment methods are data (migration 0007); the API checks a
// code exists. The shared schemas only check the shape of a code.
describe("lookup codes", () => {
  it("accepts role and payment method codes and rejects anything else", () => {
    expect(userRoleSchema.parse(" super_admin ")).toBe("super_admin");
    expect(paymentMethodSchema.parse("bank_transfer")).toBe("bank_transfer");
    for (const bad of ["", "Admin", "1viewer", "admin;drop", "a".repeat(41)]) {
      expect(userRoleSchema.safeParse(bad).success, bad).toBe(false);
      expect(paymentMethodSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});
