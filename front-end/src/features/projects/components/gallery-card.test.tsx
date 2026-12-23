import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { MeResponse } from "@hope/shared";
import { SessionProvider } from "@/components/shell/session-context";
import { renderWithQuery } from "@/test/render";
import { GalleryCard } from "./gallery-card";

const base = "https://portal.test/bff";
const project = base + "/projects/p";
const video = { projectId: "p", stage: "after", posterUrl: "/poster", url: "/movie", durationSeconds: 65 };
const videos = [
  { ...video, id: "a", caption: "Video one", sortOrder: 0 },
  { ...video, id: "b", caption: "Video two", sortOrder: 1 },
];
const writer: MeResponse = {
  user: { id: "writer", fullName: "Uploader", email: "user@example.org", role: "viewer", roleLabel: "Viewer", avatarUrl: null, mfa: true },
  permissions: ["projects:read", "projects:write"], dataScope: "all",
};
const server = setupServer(
  http.get(project + "/images", () => HttpResponse.json({ data: [] })),
  http.get(project + "/videos", () => HttpResponse.json({ data: videos })),
  http.get(project + "/uploads", () => HttpResponse.json({ data: [] })),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function show(session = writer) {
  renderWithQuery(
    <SessionProvider session={session}>
      <GalleryCard projectId="p" canWrite={session.permissions.includes("projects:write")} />
    </SessionProvider>,
  );
  return userEvent.setup();
}

it("only requests approved collections for readers, with photos before videos and no write controls", async () => {
  const privateRead = vi.fn();
  server.use(
    http.get(project + "/images", () => HttpResponse.json({ data: [{
      id: "photo", caption: "Approved", stage: "after", urls: { thumb: "/small", medium: "/medium" },
    }] })),
    http.get(project + "/uploads", () => { privateRead(); return HttpResponse.json({ data: [] }); }),
    http.get(base + "/project-uploads", () => { privateRead(); return HttpResponse.json({ data: [] }); }),
  );
  const user = show({ ...writer, permissions: ["projects:read"] });
  await screen.findByRole("button", { name: "View Approved" });
  const buttons = await screen.findAllByRole("button", { name: /View Video/ });
  expect(screen.getAllByRole("button")[0]).toHaveAccessibleName("View Approved");
  expect(screen.queryByRole("button", { name: /Remove|Move|After/ })).toBeNull();
  await user.click(buttons[0]!);
  const dialog = screen.getByRole("dialog");
  expect(dialog.querySelector("video")).toHaveAttribute("poster", "/poster");
  expect(within(dialog).queryByText("Save caption")).toBeNull();
  expect(privateRead).not.toHaveBeenCalled();
});

it("edits a caption and swaps only adjacent videos, without offering removal to a writer", async () => {
  const patch = vi.fn();
  server.use(http.patch(project + "/videos/:id", async ({ request, params }) => {
    patch(params.id, await request.json());
    return HttpResponse.json(video);
  }));
  const user = show();
  await user.click(await screen.findByRole("button", { name: /View Video one/ }));
  await user.clear(screen.getByLabelText(/Caption/));
  await user.type(screen.getByLabelText(/Caption/), "Water flowing");
  await user.click(screen.getByRole("button", { name: "Save caption" }));
  await waitFor(() => expect(patch).toHaveBeenCalledWith("a", { caption: "Water flowing" }));
  await user.keyboard("{Escape}");
  await user.click(screen.getAllByRole("button", { name: "Move later" })[0]!);
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(3));
  expect(patch.mock.calls.slice(1)).toEqual([["a", { sortOrder: 1 }], ["b", { sortOrder: 0 }]]);
  expect(screen.queryByRole("button", { name: "Remove video" })).toBeNull();
});

it("confirms video removal only with records:remove and counts a review queue across cursors", async () => {
  const removed = vi.fn();
  server.use(
    http.delete(project + "/videos/a", () => { removed(); return new HttpResponse(null, { status: 204 }); }),
    http.get(base + "/project-uploads", ({ request }) => {
      const next = new URL(request.url).searchParams.has("cursor");
      return HttpResponse.json({ data: next ? [video] : videos, nextCursor: next ? null : "next" });
    }),
  );
  const user = show({ ...writer, permissions: [...writer.permissions, "media:review", "records:remove"] });
  expect(await screen.findByRole("link", { name: "3 waiting for review" })).toHaveAttribute("href", "/media-review?project=p");
  await user.click(screen.getAllByRole("button", { name: "Remove video" })[0]!);
  expect(removed).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(removed).toHaveBeenCalledOnce());
});

it("keeps undecided files out of the gallery, explains report eligibility and shows rejection notes", async () => {
  const removed = vi.fn();
  server.use(
    http.get(project + "/uploads", () => HttpResponse.json({ data: [
      { id: "p1", kind: "image", stage: "after", status: "pending", caption: "New photo" },
      { id: "p2", kind: "image", stage: "after", status: "rejected", decisionNote: "Use daylight" },
    ] })),
    http.delete(base + "/project-uploads/p1", () => { removed(); return new HttpResponse(null, { status: 204 }); }),
  );
  const user = show();
  expect(await screen.findByText("Use daylight")).toBeVisible();
  expect(await screen.findByText(/An After photo is waiting/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "View New photo" })).toBeNull();
  expect(screen.queryByRole("link", { name: /waiting for review/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(removed).toHaveBeenCalledOnce());
});
