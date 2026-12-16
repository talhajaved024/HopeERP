import { describe, expect, it } from "vitest";
import { renderString } from "./template";
import { amountInWords, integerToWords } from "./words";

describe("integerToWords", () => {
  it("spells whole numbers", () => {
    expect(integerToWords("0")).toBe("zero");
    expect(integerToWords("7")).toBe("seven");
    expect(integerToWords("19")).toBe("nineteen");
    expect(integerToWords("40")).toBe("forty");
    expect(integerToWords("99")).toBe("ninety-nine");
    expect(integerToWords("100")).toBe("one hundred");
    expect(integerToWords("1001")).toBe("one thousand one");
    expect(integerToWords("150000")).toBe("one hundred fifty thousand");
    expect(integerToWords("1000000")).toBe("one million");
    expect(integerToWords("999999999999")).toBe(
      "nine hundred ninety-nine billion nine hundred ninety-nine million nine hundred ninety-nine thousand nine hundred ninety-nine",
    );
  });

  it("rejects anything that is not up to 12 digits", () => {
    expect(() => integerToWords("1234567890123")).toThrow();
    expect(() => integerToWords("12.5")).toThrow();
    expect(() => integerToWords("-1")).toThrow();
  });
});

describe("amountInWords", () => {
  it("writes the amount with the currency's unit names", () => {
    expect(amountInWords("150000.00", "PKR")).toBe("One hundred fifty thousand Pakistani rupees only");
    expect(amountInWords("1250.50", "USD")).toBe(
      "One thousand two hundred fifty US dollars and fifty cents only",
    );
    expect(amountInWords("0.05", "GBP")).toBe("Zero pounds sterling and five pence only");
    expect(amountInWords("10.5", "EUR")).toBe("Ten euros and fifty cents only");
  });

  it("falls back to the code for other currencies", () => {
    expect(amountInWords("21.00", "JPY")).toBe("Twenty-one JPY only");
  });

  it("is exact for amounts a float cannot hold", () => {
    expect(amountInWords("999999999999.99", "PKR")).toMatch(/nine hundred ninety-nine Pakistani rupees and ninety-nine paisa only$/);
  });
});

describe("renderString", () => {
  it("always escapes values", () => {
    const html = renderString("<p>{{name}}</p>", { name: `<script>alert("x")</script> & 'co'` });
    expect(html).toBe("<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;co&#39;</p>");
  });

  it("keeps a conditional block only when the value is a non-empty string", () => {
    const source = "a{{#if city}}<b>{{city}}</b>{{/if}}z";
    expect(renderString(source, { city: "Lahore" })).toBe("a<b>Lahore</b>z");
    expect(renderString(source, { city: "" })).toBe("az");
    expect(renderString(source, { city: null })).toBe("az");
    expect(renderString(source, { city: undefined })).toBe("az");
  });

  it("does not re-expand placeholders that arrive inside a value", () => {
    expect(renderString("{{a}}", { a: "{{b}}", b: "secret" })).toBe("&#123;&#123;b&#125;&#125;");
    const list = renderString("{{#each rows}}<i>{{v}}</i>{{/each}}{{b}}", { rows: [{ v: "{{b}}" }], b: "outer" });
    expect(list).toBe("<i>&#123;&#123;b&#125;&#125;</i>outer");
  });

  it("repeats a block per list item with the item's own values, escaped", () => {
    const source = "{{#if rows}}<ul>{{#each rows}}<li>{{name}}</li>{{/each}}</ul>{{/if}}";
    expect(renderString(source, { rows: [{ name: "A&B" }, { name: "<c>" }] })).toBe(
      "<ul><li>A&amp;B</li><li>&lt;c&gt;</li></ul>",
    );
    expect(renderString(source, { rows: [] })).toBe("");
    expect(() => renderString("{{#each rows}}x{{/each}}", { rows: "nope" })).toThrow(/not a list/);
  });

  it("throws on a placeholder with no value, so a typo cannot print a blank", () => {
    expect(() => renderString("{{missing}}", {})).toThrow(/missing/);
    expect(() => renderString("{{#if missing}}x{{/if}}", {})).toThrow(/missing/);
  });
});
