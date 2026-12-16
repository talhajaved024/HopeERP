import { describe, expect, it } from "vitest";
import { mapListRows } from "@/lib/list-cache";

const double = (row: { n: number }) => ({ n: row.n * 2 });

describe("mapListRows", () => {
  it("updates the rows of a grid page", () => {
    expect(mapListRows({ data: [{ n: 1 }, { n: 2 }], nextCursor: "c" }, double)).toEqual({
      data: [{ n: 2 }, { n: 4 }],
      nextCursor: "c",
    });
  });

  it("updates every batch of a load-more list", () => {
    const batches = {
      pages: [
        { data: [{ n: 1 }], nextCursor: "c" },
        { data: [{ n: 3 }], nextCursor: null },
      ],
      pageParams: [null, "c"],
    };
    expect(mapListRows(batches, double)).toEqual({
      pages: [
        { data: [{ n: 2 }], nextCursor: "c" },
        { data: [{ n: 6 }], nextCursor: null },
      ],
      pageParams: [null, "c"],
    });
  });

  it("leaves an empty cache entry alone", () => {
    expect(mapListRows<{ n: number }>(undefined, double)).toBeUndefined();
  });
});
