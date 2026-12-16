import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Pager } from "@/components/pager";
import type { CursorPager } from "@/lib/use-cursor-pager";

const pager = (overrides: Partial<CursorPager> = {}): CursorPager => ({
  cursor: null,
  pageIndex: 0,
  hasPrevious: false,
  next: vi.fn(),
  previous: vi.fn(),
  ...overrides,
});

describe("Pager", () => {
  it("shows the range and moves forward with the page's next cursor", async () => {
    const p = pager({ cursor: "c1", pageIndex: 1, hasPrevious: true });
    render(<Pager pager={p} count={20} pageSize={20} nextCursor="c2" noun="donor" />);
    expect(screen.getByRole("navigation", { name: "Donor pages" })).toBeInTheDocument();
    expect(screen.getByText("Showing 21–40 donors")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(p.next).toHaveBeenCalledWith("c2");
    await userEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(p.previous).toHaveBeenCalled();
  });

  it("on the first page Previous is disabled; on the last page Next is, and the end is said", () => {
    const { rerender } = render(
      <Pager pager={pager()} count={20} pageSize={20} nextCursor="c1" noun="donor" />,
    );
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();

    rerender(
      <Pager
        pager={pager({ cursor: "c1", pageIndex: 1, hasPrevious: true })}
        count={3}
        pageSize={20}
        nextCursor={null}
        noun="donor"
      />,
    );
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(screen.getByText(/Showing 21–23 donors/).closest("p")).toHaveTextContent(
      "Showing 21–23 donors — end of list",
    );
  });

  it("has no buttons when everything fits on one page", () => {
    render(<Pager pager={pager()} count={4} pageSize={20} nextCursor={null} noun="receipt" />);
    expect(screen.getByText(/Showing 1–4 receipts/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("a page opened from a link has no range, and offers the first page", () => {
    render(
      <Pager
        pager={pager({ cursor: "x", pageIndex: null, hasPrevious: true })}
        count={20}
        pageSize={20}
        nextCursor="y"
        noun="payment"
      />,
    );
    expect(screen.getByText("Showing 20 payments")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "First page" })).toBeEnabled();
  });

  it("an emptied later page says so and still lets the user go back", () => {
    render(
      <Pager
        pager={pager({ cursor: "x", pageIndex: 2, hasPrevious: true })}
        count={0}
        pageSize={20}
        nextCursor={null}
        noun="donor"
      />,
    );
    expect(screen.getByText("No donors on this page")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
  });

  it("disables both buttons while a page is loading", () => {
    render(
      <Pager
        pager={pager({ cursor: "c1", pageIndex: 1, hasPrevious: true })}
        count={20}
        pageSize={20}
        nextCursor="c2"
        noun="donor"
        loading
      />,
    );
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Next/ })).toBeDisabled();
  });
});
