import { describe, expect, it } from "vitest";
import { generateRecoveryCodes, RECOVERY_CODE_ALPHABET } from "./service";

describe("recovery codes (security audit L4)", () => {
  it("are ten distinct xxxxx-xxxxx codes drawn from the alphabet", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    const allowed = new RegExp(`^[${RECOVERY_CODE_ALPHABET}]{5}-[${RECOVERY_CODE_ALPHABET}]{5}$`);
    for (const code of codes) expect(code).toMatch(allowed);
  });

  it("use every character equally often (no modulo bias)", () => {
    const counts = new Map<string, number>();
    for (let i = 0; i < 2000; i++) {
      for (const code of generateRecoveryCodes()) {
        for (const ch of code.replace("-", "")) counts.set(ch, (counts.get(ch) ?? 0) + 1);
      }
    }
    // 200,000 characters: about 6,450 each, random spread about ±1.3 %. `byte % 31` made eight
    // characters 12.5 % likelier than the rest, far outside this bound.
    expect(counts.size).toBe(RECOVERY_CODE_ALPHABET.length);
    const values = [...counts.values()];
    expect(Math.max(...values) / Math.min(...values)).toBeLessThan(1.08);
  });
});
