import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DonorAnnouncement, DonorAnnouncementList, Problem } from "@hope/shared";
import { ApiError } from "@/lib/problem";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const donorPost = vi.fn<(path: string, body?: unknown) => Promise<void>>();
vi.mock("@/lib/donor-client", () => ({ donorPost: (path: string, body?: unknown) => donorPost(path, body) }));

const { AnnouncementBanner, AnnouncementBell } = await import("@/features/donor-portal/components/donor-announcements");

const item = (overrides: Partial<DonorAnnouncement>): DonorAnnouncement => ({
  id: "a1",
  title: "Ration drive",
  body: "Starts on Monday.\nThank you.",
  publishedAt: "2026-11-30T08:00:00.000Z",
  read: false,
  ...overrides,
});
const listOf = (...data: DonorAnnouncement[]): DonorAnnouncementList => ({ data, unreadCount: data.filter((a) => !a.read).length });
const problem = (status: number): Problem => ({ type: "https://api.hopeclub.org/problems/x", title: "x", status });

beforeEach(() => {
  refresh.mockReset();
  donorPost.mockReset();
  donorPost.mockResolvedValue(undefined);
});

describe("AnnouncementBanner (the donor's home page)", () => {
  it("shows unread announcements in full, as text, and nothing once everything is read", () => {
    const { rerender, container } = render(
      <AnnouncementBanner list={listOf(item({ body: "<b>Bold</b> & plain\nSecond line" }), item({ id: "a2", title: "Old news", read: true }))} />,
    );
    const banner = screen.getByRole("region", { name: "News from HOPE Club" });
    expect(within(banner).getByRole("heading", { name: "Ration drive" })).toBeInTheDocument();
    expect(within(banner).queryByText("Old news")).not.toBeInTheDocument();
    // Markup typed by staff is shown as typed, never interpreted.
    expect(within(banner).getByText(/<b>Bold<\/b> & plain/)).toBeInTheDocument();
    expect(container.querySelector("b")).toBeNull();

    rerender(<AnnouncementBanner list={listOf(item({ read: true }))} />);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("marks one as read with Got it, hides it at once and re-reads the page", async () => {
    render(<AnnouncementBanner list={listOf(item({}), item({ id: "a2", title: "Winter appeal" }))} />);
    const acknowledge = screen.getByRole("button", { name: "Got it: mark “Ration drive” as read" });
    expect(acknowledge).toHaveTextContent(/^Got it$/);
    await userEvent.click(acknowledge);

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Ration drive" })).not.toBeInTheDocument());
    expect(donorPost).toHaveBeenCalledWith("/announcements/a1/read", undefined);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Winter appeal" })).toBeInTheDocument();
  });

  it("shows three at most and points to the bell for the rest", () => {
    render(<AnnouncementBanner list={listOf(...[1, 2, 3, 4, 5].map((n) => item({ id: `a${n}`, title: `News ${n}` })))} />);
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getByText(/2 more unread announcements: open the bell/)).toBeInTheDocument();
  });

  it("keeps the announcement and says so when the mark could not be saved", async () => {
    donorPost.mockRejectedValue(new ApiError(problem(503)));
    render(<AnnouncementBanner list={listOf(item({}))} />);
    await userEvent.click(screen.getByRole("button", { name: /Got it/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't save that. Please try again.");
    expect(screen.getByRole("heading", { name: "Ration drive" })).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("renews a session that ran out while the page was open, then saves the mark", async () => {
    donorPost.mockRejectedValueOnce(new ApiError(problem(401)));
    render(<AnnouncementBanner list={listOf(item({}))} />);
    await userEvent.click(screen.getByRole("button", { name: /Got it/ }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(donorPost.mock.calls.map(([path]) => path)).toEqual(["/announcements/a1/read", "/auth/refresh", "/announcements/a1/read"]);
  });
});

describe("AnnouncementBell (the donor's header)", () => {
  it("counts the unread ones and lists every announcement, read or not", async () => {
    render(<AnnouncementBell list={listOf(item({}), item({ id: "a2", title: "Old news", read: true }))} />);
    const bell = screen.getByRole("button", { name: "Announcements, 1 unread" });
    expect(bell).toHaveTextContent("1");

    await userEvent.click(bell);
    const panel = await screen.findByRole("dialog", { name: "Announcements" });
    expect(within(panel).getByRole("heading", { name: "Ration drive" })).toBeInTheDocument();
    expect(within(panel).getByRole("heading", { name: "Old news" })).toBeInTheDocument();
    expect(within(panel).getAllByText("New")).toHaveLength(1);
    const mark = within(panel).getByRole("button", { name: "Mark as read: Ration drive" });
    expect(mark).toHaveTextContent(/^Mark as read$/);
    expect(within(panel).queryByRole("button", { name: "Mark as read: Old news" })).not.toBeInTheDocument();
  });

  it("marks everything read at once and drops the count", async () => {
    render(<AnnouncementBell list={listOf(item({}), item({ id: "a2", title: "Winter appeal" }))} />);
    await userEvent.click(screen.getByRole("button", { name: "Announcements, 2 unread" }));
    await userEvent.click(await screen.findByRole("button", { name: "Mark all as read" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Announcements" })).toBeInTheDocument());
    expect(donorPost).toHaveBeenCalledWith("/announcements/read-all", undefined);
    expect(screen.queryByText("New")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark all as read" })).not.toBeInTheDocument();
  });

  it("has no count, and says so, when there is nothing to show", async () => {
    render(<AnnouncementBell list={listOf()} />);
    const bell = screen.getByRole("button", { name: "Announcements" });
    expect(bell).toHaveTextContent("");
    await userEvent.click(bell);
    expect(await screen.findByText("No announcements at the moment.")).toBeInTheDocument();
  });

  it("caps the count at 9+", () => {
    render(<AnnouncementBell list={listOf(...Array.from({ length: 12 }, (_, n) => item({ id: `a${n}`, title: `News ${n}` })))} />);
    expect(screen.getByRole("button", { name: "Announcements, 12 unread" })).toHaveTextContent("9+");
  });
});
