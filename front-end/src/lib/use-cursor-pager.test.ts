import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { useCursorPager } from "@/lib/use-cursor-pager";

/** The pager with its URL cursor held in state, as a screen holds it in the URL. */
function usePagerHarness(initialFilters: string, initialCursor = "") {
  const [filters, setFilters] = useState(initialFilters);
  const [url, setUrl] = useState(initialCursor);
  const pager = useCursorPager(filters, url, (cursor) => setUrl(cursor ?? ""));
  return { pager, url, setFilters };
}

describe("useCursorPager", () => {
  it("starts on the first page", () => {
    const { result } = renderHook(() => usePagerHarness("{}"));
    expect(result.current.pager).toMatchObject({ cursor: null, pageIndex: 0, hasPrevious: false });
  });

  it("walks forward and back through the cursors it has seen", () => {
    const { result } = renderHook(() => usePagerHarness("{}"));
    act(() => result.current.pager.next("c1"));
    expect(result.current.pager).toMatchObject({ cursor: "c1", pageIndex: 1, hasPrevious: true });
    expect(result.current.url).toBe("c1");

    act(() => result.current.pager.next("c2"));
    expect(result.current.pager).toMatchObject({ cursor: "c2", pageIndex: 2 });

    act(() => result.current.pager.previous());
    expect(result.current.pager).toMatchObject({ cursor: "c1", pageIndex: 1 });
    act(() => result.current.pager.previous());
    expect(result.current.pager).toMatchObject({ cursor: null, pageIndex: 0, hasPrevious: false });
    expect(result.current.url).toBe("");
  });

  it("opens the page in the URL; its number is unknown and Previous goes to the first page", () => {
    const { result } = renderHook(() => usePagerHarness("{}", "linked"));
    expect(result.current.pager).toMatchObject({
      cursor: "linked",
      pageIndex: null,
      hasPrevious: true,
    });
    act(() => result.current.pager.previous());
    expect(result.current.pager).toMatchObject({ cursor: null, pageIndex: 0 });
  });

  it("goes back to the first page, and clears the URL, when the filters change", () => {
    const { result } = renderHook(() => usePagerHarness('{"q":""}'));
    act(() => result.current.pager.next("c1"));
    act(() => result.current.pager.next("c2"));

    act(() => result.current.setFilters('{"q":"khan"}'));
    expect(result.current.pager).toMatchObject({ cursor: null, pageIndex: 0, hasPrevious: false });
    expect(result.current.url).toBe("");

    // Paging again starts a new trail for the new filters.
    act(() => result.current.pager.next("k1"));
    expect(result.current.pager).toMatchObject({ cursor: "k1", pageIndex: 1 });
    act(() => result.current.pager.previous());
    expect(result.current.pager.cursor).toBeNull();
  });
});
