import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationItem, NotificationList } from "@hope/shared";
import type { BffRequestInit } from "@/lib/bff-client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { renderWithQuery } from "@/test/render";
import { NotificationBell as Bell, RING_EVERY_MS } from "@/components/shell/notification-bell";

/** The portal shell provides the tooltip context. */
const NotificationBell = () => (
  <TooltipProvider>
    <Bell />
  </TooltipProvider>
);

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const getMock = vi.fn<(path: string, signal?: AbortSignal, init?: Omit<BffRequestInit, "method" | "body" | "signal">) => Promise<NotificationList>>();
const writeMock = vi.fn<(path: string, init?: BffRequestInit) => Promise<void>>();
vi.mock("@/lib/bff-client", () => ({
  bffGet: (path: string, signal?: AbortSignal, init?: Omit<BffRequestInit, "method" | "body" | "signal">) => getMock(path, signal, init),
  bff: (path: string, init?: BffRequestInit) => writeMock(path, init),
}));

const item = (over: Partial<NotificationItem>): NotificationItem => ({
  id: "1",
  kind: "donor_created",
  label: "New donor",
  tone: "primary",
  subject: "Ayesha Khan",
  detail: "DN-000123",
  amount: null,
  currency: null,
  href: "/donors/d1",
  actorName: "Sara Finance",
  createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  read: false,
  ...over,
});

const list = (data: NotificationItem[], unreadCount: number, over: Partial<NotificationList> = {}): NotificationList => ({
  enabled: true,
  data,
  unreadCount,
  nextCursor: null,
  ...over,
});

beforeEach(() => {
  getMock.mockReset();
  writeMock.mockReset();
  writeMock.mockResolvedValue(undefined);
  push.mockReset();
});

describe("NotificationBell", () => {
  it("is not shown to a role that receives no notifications", async () => {
    getMock.mockResolvedValue(list([], 0, { enabled: false }));
    const { container } = renderWithQuery(<NotificationBell />);
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /Notifications/ })).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });

  it("reads the signed-in person's own list and shows the unread count", async () => {
    getMock.mockResolvedValue(list([item({})], 3));
    renderWithQuery(<NotificationBell />);
    expect(await screen.findByRole("button", { name: "Notifications, 3 unread" })).toBeInTheDocument();
    // Never scoped to a viewed portal.
    expect(getMock.mock.calls[0]?.[0]).toBe("/notifications?limit=20");
    expect(getMock.mock.calls[0]?.[2]).toMatchObject({ own: true });
  });

  it.each([
    ["media_submitted", "Photos or videos to review", "/media-review?project=p"],
    ["families_submitted", "Families to review", "/media-review?tab=families&project=p"],
  ])("uses the server label, icon and filtered link for %s", async (kind, label, href) => {
    getMock.mockResolvedValue(list([item({ kind, label, href, tone: "warning" })], 1));
    renderWithQuery(<NotificationBell />);
    await userEvent.click(await screen.findByRole("button", { name: /Notifications/ }));
    const row = screen.getByRole("button", { name: new RegExp(label) });
    expect(row.querySelector("svg")).toBeTruthy();
    await userEvent.click(row);
    expect(push).toHaveBeenCalledWith(href);
  });

  it("caps the badge at 99+", async () => {
    getMock.mockResolvedValue(list([item({})], 100));
    renderWithQuery(<NotificationBell />);
    expect(await screen.findByRole("button", { name: "Notifications, more than 99 unread" })).toHaveTextContent("99+");
  });

  it("lists notifications with labels, amounts and who did it, and opens the record", async () => {
    getMock.mockResolvedValue(
      list(
        [
          item({}),
          item({ id: "2", kind: "payment_recorded", label: "Payment received", tone: "success", amount: "5000.00", currency: "PKR", detail: "Bank transfer", href: "/donations/x1", read: true }),
        ],
        1,
      ),
    );
    renderWithQuery(<NotificationBell />);
    await userEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    const panel = await screen.findByRole("list", { name: "Notifications" });
    const rows = within(panel).getAllByRole("button");
    expect(rows[0]).toHaveTextContent("New donor");
    expect(rows[0]).toHaveTextContent("Ayesha Khan");
    expect(rows[0]).toHaveTextContent("DN-000123 · by Sara Finance");
    expect(rows[0]).toHaveTextContent("5 min. ago");
    expect(rows[0]).toHaveTextContent("Unread.");
    expect(rows[1]).toHaveTextContent("Ayesha Khan — PKR 5,000.00");
    expect(rows[1]).not.toHaveTextContent("Unread.");

    await userEvent.click(rows[0]!);
    expect(writeMock).toHaveBeenCalledWith("/notifications/1/read", expect.objectContaining({ method: "POST", own: true }));
    expect(push).toHaveBeenCalledWith("/donors/d1");
  });

  it("marks everything read at once", async () => {
    getMock.mockResolvedValueOnce(list([item({})], 1)).mockResolvedValue(list([item({ read: true })], 0));
    renderWithQuery(<NotificationBell />);
    await userEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    await userEvent.click(await screen.findByRole("button", { name: "Mark all read" }));
    expect(writeMock).toHaveBeenCalledWith("/notifications/read-all", expect.objectContaining({ method: "POST", own: true }));
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark all read" })).toBeDisabled();
  });

  it("says when there is nothing to show", async () => {
    getMock.mockResolvedValue(list([], 0));
    renderWithQuery(<NotificationBell />);
    await userEvent.click(await screen.findByRole("button", { name: "Notifications" }));
    expect(await screen.findByText("You're all caught up")).toBeInTheDocument();
  });
});

describe("ringing", () => {
  const bellIcon = () => screen.getByRole("button", { name: /^Notifications/ }).querySelector("svg");

  it("rings when something unread arrives, and again every 3 seconds while it stays unread", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      getMock.mockResolvedValue(list([item({})], 1));
      renderWithQuery(<NotificationBell />);
      await screen.findByRole("button", { name: "Notifications, 1 unread" });
      const first = bellIcon();
      expect(first).toHaveAttribute("data-ringing");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(RING_EVERY_MS + 100);
      });
      // A fresh element: the swing animation starts over.
      expect(RING_EVERY_MS).toBe(3_000);
      expect(bellIcon()).not.toBe(first);
      expect(bellIcon()).toHaveAttribute("data-ringing");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays still when everything is read, and while the panel is open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      getMock.mockResolvedValue(list([item({ read: true })], 0));
      renderWithQuery(<NotificationBell />);
      await screen.findByRole("button", { name: "Notifications" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(13_000);
      });
      expect(bellIcon()).not.toHaveAttribute("data-ringing");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not ring while the panel is open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      getMock.mockResolvedValue(list([item({})], 1));
      renderWithQuery(<NotificationBell />);
      const button = await screen.findByRole("button", { name: "Notifications, 1 unread" });
      await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(button);
      const before = bellIcon();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(25_000);
      });
      expect(bellIcon()).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("for people who receive no notifications", () => {
  it("asks once and never polls again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      getMock.mockResolvedValue(list([], 0, { enabled: false }));
      renderWithQuery(<NotificationBell />);
      await waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        window.dispatchEvent(new Event("focus"));
      });
      expect(getMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
