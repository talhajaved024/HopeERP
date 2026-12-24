import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Announcement, AnnouncementList, MeResponse } from "@hope/shared";
import { SessionProvider } from "@/components/shell/session-context";
import { ApiError } from "@/lib/problem";
import { renderWithQuery } from "@/test/render";
import { AnnouncementsView } from "@/features/announcements/components/announcements-view";

const api = {
  fetchAnnouncements: vi.fn<() => Promise<AnnouncementList>>(),
  createAnnouncement: vi.fn<(body: Record<string, unknown>) => Promise<Announcement>>(),
  updateAnnouncement: vi.fn<(id: string, body: Record<string, unknown>) => Promise<Announcement>>(),
  withdrawAnnouncement: vi.fn<(id: string) => Promise<Announcement>>(),
};
vi.mock("@/features/announcements/api", () => ({
  announcementsKey: ["announcements"],
  fetchAnnouncements: () => api.fetchAnnouncements(),
  createAnnouncement: (body: Record<string, unknown>) => api.createAnnouncement(body),
  updateAnnouncement: (id: string, body: Record<string, unknown>) => api.updateAnnouncement(id, body),
  withdrawAnnouncement: (id: string) => api.withdrawAnnouncement(id),
}));

const announcement = (overrides: Partial<Announcement>): Announcement => ({
  id: "a1",
  title: "Ration drive",
  body: "Starts on Monday.",
  status: "live",
  publishedAt: "2026-11-30T08:00:00.000Z",
  expiresOn: null,
  withdrawnAt: null,
  authorName: "Ada Admin",
  readCount: 3,
  ...overrides,
});

const session = (viewAs?: MeResponse["viewAs"]): MeResponse => ({
  user: { id: "u1", email: "admin@hopeclub.org", fullName: "Ada Admin", role: "admin", roleLabel: "Manager Operations", avatarUrl: null, mfa: true },
  permissions: ["announcements:manage"],
  dataScope: "own",
  ...(viewAs ? { viewAs } : {}),
});

const show = (viewAs?: MeResponse["viewAs"]) =>
  renderWithQuery(
    <SessionProvider session={session(viewAs)}>
      <AnnouncementsView />
    </SessionProvider>,
  );

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
});

describe("Admin → Announcements", () => {
  it("lists announcements with their state, writer and how many donors read them", async () => {
    api.fetchAnnouncements.mockResolvedValue({
      audience: 12,
      data: [
        announcement({}),
        // Written by a super admin: the name is not sent to other staff.
        announcement({ id: "a2", title: "Winter appeal", status: "expired", expiresOn: "2026-11-01", authorName: null, readCount: 1 }),
        announcement({ id: "a3", title: "Wrong date", status: "withdrawn", withdrawnAt: "2026-11-20T08:00:00.000Z", readCount: 0 }),
      ],
    });
    show();

    const live = await screen.findByRole("row", { name: /Ration drive/ });
    expect(within(live).getByText("Shown to donors")).toBeInTheDocument();
    expect(within(live).getByText("by Ada Admin")).toBeInTheDocument();
    expect(within(live).getByText("Until withdrawn")).toBeInTheDocument();
    expect(screen.getByText(/12 donor accounts can sign in today/)).toBeInTheDocument();

    const ended = screen.getByRole("row", { name: /Winter appeal/ });
    expect(within(ended).getByText("Ended")).toBeInTheDocument();
    expect(within(ended).queryByText(/^by /)).not.toBeInTheDocument();
    expect(within(ended).getByRole("button", { name: "Edit Winter appeal" })).toBeInTheDocument();

    // A withdrawn announcement stays listed and has no actions left.
    const withdrawn = screen.getByRole("row", { name: /Wrong date/ });
    expect(within(withdrawn).getByText("Withdrawn")).toBeInTheDocument();
    expect(within(withdrawn).queryByRole("button")).not.toBeInTheDocument();
  });

  it("publishes a new announcement after checking the title and the message", async () => {
    api.fetchAnnouncements.mockResolvedValue({ audience: 4, data: [] });
    api.createAnnouncement.mockResolvedValue(announcement({}));
    show();

    expect(await screen.findByText("No announcements yet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "New announcement" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/every donor with a portal account \(4 today\)/)).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText(/Title/), "Hi");
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish to donors" }));
    expect(await within(dialog).findByText("Enter a title of at least 3 characters")).toBeInTheDocument();
    expect(within(dialog).getByText("Write the message")).toBeInTheDocument();
    expect(api.createAnnouncement).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText(/Title/), " there, donors ");
    await userEvent.type(within(dialog).getByLabelText(/Message/), "The drive starts on Monday.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish to donors" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.createAnnouncement).toHaveBeenCalledWith({ title: "Hi there, donors", body: "The drive starts on Monday.", expiresOn: null });
  });

  it("corrects a published announcement, and shows what the server refuses under the field", async () => {
    api.fetchAnnouncements.mockResolvedValue({ audience: 4, data: [announcement({ expiresOn: "2099-01-31" })] });
    api.updateAnnouncement.mockRejectedValueOnce(
      new ApiError({ type: "https://api.hopeclub.org/problems/validation-failed", title: "x", status: 422, errors: [{ path: "expiresOn", message: "Choose today or a later date" }] }),
    );
    api.updateAnnouncement.mockResolvedValueOnce(announcement({ title: "Ration drive (new date)" }));
    show();

    await userEvent.click(await screen.findByRole("button", { name: "Edit Ration drive" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText(/Title/)).toHaveValue("Ration drive");
    expect(within(dialog).getByLabelText(/Show until/)).toHaveValue("31/01/2099");

    await userEvent.type(within(dialog).getByLabelText(/Title/), " (new date)");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByText("Choose today or a later date")).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.updateAnnouncement).toHaveBeenLastCalledWith("a1", { title: "Ration drive (new date)", body: "Starts on Monday.", expiresOn: "2099-01-31" });
  });

  it("withdraws only after confirming", async () => {
    api.fetchAnnouncements.mockResolvedValue({ audience: 4, data: [announcement({})] });
    api.withdrawAnnouncement.mockResolvedValue(announcement({ status: "withdrawn" }));
    show();

    await userEvent.click(await screen.findByRole("button", { name: "Withdraw Ration drive" }));
    const confirm = screen.getByRole("alertdialog");
    expect(within(confirm).getByText(/cannot be\s+published again/)).toBeInTheDocument();
    expect(api.withdrawAnnouncement).not.toHaveBeenCalled();

    await userEvent.click(within(confirm).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(api.withdrawAnnouncement).toHaveBeenCalledWith("a1"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("offers no way to write or withdraw in a read-only view of someone's portal", async () => {
    api.fetchAnnouncements.mockResolvedValue({ audience: 4, data: [announcement({})] });
    show({ id: "v1", user: { id: "u2", email: "other@hopeclub.org", fullName: "Other Admin", role: "admin", roleLabel: "Manager Operations", avatarUrl: null }, canWrite: false, expiresAt: "2026-11-30T09:00:00.000Z" } as MeResponse["viewAs"]);

    expect(await screen.findByRole("row", { name: /Ration drive/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New announcement" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit|Withdraw/ })).not.toBeInTheDocument();
  });
});
