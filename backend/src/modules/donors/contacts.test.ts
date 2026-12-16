import { describe, expect, it } from "vitest";
import { displayPhone, whatsappNumber } from "./contacts";

describe("whatsappNumber", () => {
  it("gives the international digits WhatsApp addresses, Pakistani numbers without a country code included", () => {
    expect(whatsappNumber("0300 1234567")).toBe("923001234567");
    expect(whatsappNumber("+92 300 1234567")).toBe("923001234567");
    expect(whatsappNumber("0092-300-1234567")).toBe("923001234567");
    expect(whatsappNumber("300 1234567")).toBe("923001234567");
    expect(whatsappNumber("+44 20 7946 0958")).toBe("442079460958");
  });

  it("is null for nothing, or for what cannot be a full international number", () => {
    expect(whatsappNumber(null)).toBeNull();
    expect(whatsappNumber("")).toBeNull();
    expect(whatsappNumber("5123456")).toBeNull(); // 7 digits
    expect(whatsappNumber("+1234567890123456")).toBeNull(); // 16 digits
  });
});

describe("displayPhone", () => {
  it("shows a Pakistani mobile number grouped, and others with their +country code", () => {
    expect(displayPhone("923001234567", false)).toBe("+92 300 1234567");
    expect(displayPhone("442079460958", false)).toBe("+442079460958");
  });

  it("hides the middle when masked, keeping enough to recognise the number", () => {
    expect(displayPhone("923001234567", true)).toBe("+92 300 ••• 4567");
    expect(displayPhone("442079460958", true)).toBe("+44207 ••• 0958");
  });
});
