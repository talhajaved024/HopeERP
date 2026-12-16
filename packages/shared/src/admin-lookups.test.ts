import { describe, expect, it } from "vitest";
import { lookupCodeFrom, lookupItemCreateSchema, lookupItemUpdateSchema } from "./admin-lookups";
import { LOOKUP_CODE_PATTERN } from "./constants";
import { donationCreateSchema } from "./donations";

describe("lookupCodeFrom", () => {
  it("makes a short stable name from a label", () => {
    expect(lookupCodeFrom("HC UBL")).toBe("hc_ubl");
    expect(lookupCodeFrom("  WhatsApp - Instagram ")).toBe("whatsapp_instagram");
    expect(lookupCodeFrom("Water Bottles")).toBe("water_bottles");
  });

  it("always gives something the database accepts, whatever is typed", () => {
    for (const label of ["3rd Party Wallet", "راشن", "--", "A", "x".repeat(300), "Çağrı & Sons (2026)"]) {
      expect(lookupCodeFrom(label), label).toMatch(LOOKUP_CODE_PATTERN);
    }
  });
});

describe("lookup entry input", () => {
  it("trims the name and treats empty bank details as not given", () => {
    expect(lookupItemCreateSchema.parse({ label: "  Meezan  ", bankName: " ", accountNumber: " PK36 " })).toEqual({
      label: "Meezan",
      accountNumber: "PK36",
    });
    expect(lookupItemCreateSchema.safeParse({ label: "x" }).success).toBe(false);
  });

  it("needs at least one change, and clears a detail with null or an empty string", () => {
    expect(lookupItemUpdateSchema.safeParse({}).success).toBe(false);
    expect(lookupItemUpdateSchema.parse({ details: "" })).toEqual({ details: null });
    expect(lookupItemUpdateSchema.parse({ isActive: false })).toEqual({ isActive: false });
  });
});

describe("the sheet's donation fields", () => {
  const base = { donorId: "7b1d2c3e-4f50-4a61-8b72-9c83d0e1f2a3", donationDate: "2026-09-09", amount: "5000" };

  it("are all optional, and an empty field means not given", () => {
    const parsed = donationCreateSchema.parse({ ...base, source: "", paymentMode: "", projectId: "", referenceCode: "  ", notes: "" });
    expect(parsed).toEqual({ ...base, currency: "PKR" });
  });

  it("accept the sheet's values and refuse anything else", () => {
    const parsed = donationCreateSchema.parse({ ...base, paymentMode: "installment", source: "whatsapp_instagram", referenceCode: " DN-02 ", beneficiaryName: "A parent" });
    expect(parsed).toMatchObject({ paymentMode: "installment", source: "whatsapp_instagram", referenceCode: "DN-02", beneficiaryName: "A parent" });
    expect(donationCreateSchema.safeParse({ ...base, paymentMode: "weekly" }).success).toBe(false);
    expect(donationCreateSchema.safeParse({ ...base, source: "Not A Code" }).success).toBe(false);
    expect(donationCreateSchema.safeParse({ ...base, projectId: "not-a-uuid" }).success).toBe(false);
  });
});
