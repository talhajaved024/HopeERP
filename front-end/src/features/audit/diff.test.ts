import { describe, expect, it } from "vitest";
import { diffSnapshots, summarizeChange } from "@/features/audit/diff";

describe("diffSnapshots", () => {
  it("marks changed fields, puts them first and updated_at last", () => {
    const rows = diffSnapshots(
      { id: "1", city: null, name: "Ali", updated_at: "a" },
      { id: "1", city: "Multan", name: "Ali", updated_at: "b" },
    );
    expect(rows.map((r) => [r.field, r.changed])).toEqual([
      ["city", true],
      ["id", false],
      ["name", false],
      ["updated_at", true],
    ]);
    expect(rows[0]).toEqual({ field: "city", before: null, after: "Multan", changed: true });
  });

  it("treats every set field of an insert or delete as changed, and stringifies non-strings", () => {
    const inserted = diffSnapshots(null, { amount: 100, tags: ["a"], note: null });
    expect(inserted.find((r) => r.field === "amount")).toEqual({ field: "amount", before: null, after: "100", changed: true });
    expect(inserted.find((r) => r.field === "tags")?.after).toBe('["a"]');
    expect(inserted.find((r) => r.field === "note")?.changed).toBe(false);
    expect(diffSnapshots({ a: "x" }, null)[0]).toEqual({ field: "a", before: "x", after: null, changed: true });
  });

  it("handles events with no snapshots", () => {
    expect(diffSnapshots(null, null)).toEqual([]);
  });
});

describe("summarizeChange", () => {
  it("lists the changed fields of an update, ignoring updated_at", () => {
    expect(summarizeChange({ a: 1, b: 2, updated_at: "x" }, { a: 1, b: 3, updated_at: "y" })).toBe("b");
    expect(summarizeChange({ a: 1, updated_at: "x" }, { a: 1, updated_at: "y" })).toBe("No field changes");
    expect(summarizeChange(null, { a: 1 })).toBe("");
  });
});
