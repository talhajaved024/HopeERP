import { describe, expect, it } from "vitest";
import { countryName, formatReceiptAmount, formatReceiptPhone, formatSlashDate, sponsoredPhrase } from "./document";
import { stampSvg } from "./stamp";

describe("receipt formatting (the club's paper receipt)", () => {
  it("writes dates as dd/mm/yyyy", () => {
    expect(formatSlashDate("2026-12-15")).toBe("15/12/2026");
    expect(formatSlashDate("2026-01-05T00:00:00Z")).toBe("05/01/2026");
  });

  it("groups amounts and drops a zero fraction, from the decimal string (never a float)", () => {
    expect(formatReceiptAmount("2000.00")).toBe("2,000");
    expect(formatReceiptAmount("1250000.50")).toBe("1,250,000.50");
    expect(formatReceiptAmount("0.05")).toBe("0.05");
    expect(formatReceiptAmount("999")).toBe("999");
  });

  it("writes Pakistani numbers like the paper receipt, others with their country code", () => {
    expect(formatReceiptPhone("0317 2000678")).toBe("317 2000678");
    expect(formatReceiptPhone("+92 317 2000678")).toBe("317 2000678");
    expect(formatReceiptPhone("+44 20 7946 0958")).toBe("+442079460958");
    expect(formatReceiptPhone(null)).toBe("");
  });

  it("names countries from their 2-letter code", () => {
    expect(countryName("PK")).toBe("Pakistan");
    expect(countryName("gb")).toBe("United Kingdom");
    expect(countryName(null)).toBe("");
  });

  it("names what was sponsored: one project, several, or none", () => {
    expect(sponsoredPhrase(["Gaza"])).toBe("Gaza Project");
    expect(sponsoredPhrase(["Thar Water Project"])).toBe("Thar Water Project");
    expect(sponsoredPhrase(["Gaza", "Thar Water", "Gaza"])).toBe("Gaza and Thar Water Projects");
    expect(sponsoredPhrase([])).toBe("");
  });
});

describe("stampSvg", () => {
  it("draws the rings, the name and contact along the arcs, and the logo in the centre", () => {
    const svg = stampSvg({ logo: "data:image/png;base64,AAAA", contact: "+92 3260666778" });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("-HOPE CLUB-");
    expect(svg).toContain("Contact:+92 3260666778");
    expect(svg).toContain('href="data:image/png;base64,AAAA"');
    expect(svg.match(/<circle /g)!.length).toBeGreaterThanOrEqual(5);
  });

  it("escapes text and leaves the centre empty without a logo", () => {
    const svg = stampSvg({ logo: "", contact: "<x>&" });
    expect(svg).toContain("Contact:&#60;x&#62;&#38;");
    expect(svg).not.toContain("<image");
  });
});
