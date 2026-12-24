import { chooseOption } from "@/test/controls";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { MeResponse } from "@hope/shared";
import { visiblePages } from "@/components/shell/nav";
import { SessionProvider } from "@/components/shell/session-context";
import { renderWithQuery } from "@/test/render";
import { ReviewView } from "./review-view";

const base = "https://portal.test/bff";
const media = base + "/project-uploads";
const project = { id: "10000000-0000-4000-8000-000000000001", title: "School", projectCode: "HP-1" };
const manager: MeResponse = {
  user: { id: "u", fullName: "Reviewer", email: "a@example.org", role: "viewer", roleLabel: "Viewer", avatarUrl: null, mfa: true },
  permissions: ["media:review", "projects:read"], dataScope: "all",
};
const row = {
  projectId: project.id, projectTitle: project.title, projectCode: project.projectCode,
  status: "pending", stage: "after", kind: "image", uploadedByName: null, thumbUrl: "/thumb", url: "/full",
  fitsWhatsapp: true, createdAt: "2026-12-23T12:00:00Z",
};
const ids = [1, 2, 3].map(value => "20000000-0000-4000-8000-00000000000" + value);
const rows = ids.map((id, index) => ({ ...row, id, caption: "Photo " + index }));
const list = (data: unknown[]) => HttpResponse.json({ data, nextCursor: null });
const server = setupServer(
  http.get(base + "/projects", () => list([project])),
  http.get(media, () => list(rows)),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function show(searchParams = "", session = manager) {
  const rendered = renderWithQuery(
    <SessionProvider session={session}>
      <NuqsTestingAdapter searchParams={searchParams} hasMemory><ReviewView /></NuqsTestingAdapter>
    </SessionProvider>,
  );
  return { ...rendered, user: userEvent.setup() };
}
const button = (name: string) => screen.getByRole("button", { name });

it("gates Review by permission, including in read-only views", async () => {
  expect(visiblePages([]).some(item => item.href === "/media-review")).toBe(false);
  expect(visiblePages(manager.permissions).at(-1)?.href).toBe("/media-review");
  const denied = show("", { ...manager, permissions: ["projects:read"] });
  expect(denied.container).toBeEmptyDOMElement();
  denied.unmount();
  const { user } = show("", { ...manager, viewAs: { id: "v", canWrite: false, expiresAt: row.createdAt } });
  await user.click(await screen.findByRole("button", { name: /Open After photo · Photo 0/ }));
  expect(screen.getByRole("link", { hidden: true })).toHaveAttribute("href", "/view-as/v/projects/" + project.id);
  expect(screen.queryByRole("checkbox", { hidden: true })).toBeNull();
  expect(screen.queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
});

it("posts one ordered batch, shows a 409 and reloads the same project and status without retrying", async () => {
  const reads: URL[] = [];
  const writes = vi.fn();
  server.use(
    http.get(media, ({ request }) => {
      reads.push(new URL(request.url));
      return list(reads.length > 1 ? rows.slice(1) : rows);
    }),
    http.post(media + "/approve", async ({ request }) => {
      writes(await request.json());
      return HttpResponse.json({ title: "Already decided", detail: "Another decision was saved." }, { status: 409 });
    }),
  );
  const { user } = show("?project=" + project.id + "&status=all");
  const choices = await screen.findAllByRole("checkbox");
  await user.click(choices[2]!);
  await user.click(choices[0]!);
  await user.click(button("Approve 2"));
  await screen.findByText("Another decision was saved.");
  await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(2));
  expect(writes).toHaveBeenCalledExactlyOnceWith({ items: [{ id: ids[2] }, { id: ids[0] }] });
  expect(reads).toHaveLength(2);
  for (const url of reads) expect(Object.fromEntries(url.searchParams)).toEqual({ status: "all", projectId: project.id, limit: "20" });
  expect(screen.getByLabelText("Status")).toHaveValue("all");
  expect(screen.getByLabelText("Project")).toHaveValue(project.id);
});

it("navigates from the keyboard, ignores typed shortcuts and submits an edited stage and caption", async () => {
  const writes = vi.fn();
  server.use(http.post(media + "/approve", async ({ request }) => {
    writes(await request.json());
    return list([]);
  }));
  const { user } = show();
  const open = await screen.findByRole("button", { name: /Photo 0/ });
  open.focus();
  await user.keyboard("{ArrowRight}{Enter}");
  await screen.findByRole("dialog");
  expect(screen.getByLabelText(/Caption/)).toHaveValue("Photo 1");
  await user.keyboard("{ArrowLeft}");
  await chooseOption(user, screen.getByLabelText("Stage"), "before");
  const caption = screen.getByLabelText(/Caption/);
  await user.clear(caption);
  await user.type(caption, "Garden");
  expect(writes).not.toHaveBeenCalled();
  screen.getByRole("dialog").focus();
  await user.keyboard("a");
  await waitFor(() => expect(writes).toHaveBeenCalledWith({ items: [{ id: ids[0], caption: "Garden", stage: "before" }] }));
});

it("validates one shared reason for a project and labels large videos and anonymous senders", async () => {
  const writes = vi.fn();
  server.use(
    http.get(media, () => list([...rows.slice(0, 2), { ...rows[2], kind: "video", durationSeconds: 327, fitsWhatsapp: false }])),
    http.post(media + "/reject", async ({ request }) => {
      writes(await request.json());
      return list([]);
    }),
  );
  const { user } = show();
  await screen.findByText("Too large for WhatsApp: shown in the portals only.");
  expect(screen.getByText("5:27")).toBeVisible();
  expect(screen.getAllByText("A staff member")).toHaveLength(3);
  await user.click(button("Select whole project"));
  await user.click(button("Reject 3…"));
  await user.click(button("Reject"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Say why");
  expect(writes).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText(/Reason/), "Too dark");
  await user.click(button("Reject"));
  await waitFor(() => expect(writes).toHaveBeenCalledWith({ ids, note: "Too dark" }));
});

it("rejects a family only with a reason and keeps the project filter", async () => {
  const writes = vi.fn();
  const family = { ...rows[0], vendor: { name: "Builder", vendorCode: "VN-1" }, familyCount: 2, headOfFamily: "Family A" };
  server.use(
    http.get(base + "/family-submissions", ({ request }) => list(new URL(request.url).searchParams.get("projectId") === project.id ? [family] : [])),
    http.post(base + "/family-submissions/" + ids[0] + "/reject", async ({ request }) => {
      writes(await request.json());
      return HttpResponse.json(family);
    }),
  );
  const { user } = show("?tab=families&project=" + project.id);
  await user.click(within(await screen.findByRole("table")).getByRole("button", { name: "Reject…" }));
  await user.click(button("Reject"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Say why");
  await user.type(screen.getByLabelText(/Reason/), "Please check the count");
  await user.click(button("Reject"));
  await waitFor(() => expect(writes).toHaveBeenCalledWith({ note: "Please check the count" }));
});

it("advances after either decision, preserves other selections and closes after the last", async () => {
  let waiting = [...rows];
  function remove(id: string) {
    waiting = waiting.filter(file => file.id !== id);
    return list([]);
  }
  server.use(
    http.get(media, () => list(waiting)),
    http.post(media + "/approve", async ({ request }) => remove((await request.json() as { items: { id: string }[] }).items[0]!.id)),
    http.post(media + "/reject", async ({ request }) => remove((await request.json() as { ids: string[] }).ids[0]!)),
  );
  const { user } = show();
  const checks = await screen.findAllByRole("checkbox");
  await user.click(checks[0]!);
  await user.click(checks[2]!);
  await user.click(screen.getByRole("button", { name: /Open.*Photo 0/ }));
  await user.click(button("Approve"));
  await waitFor(() => expect(screen.getByLabelText(/Caption/)).toHaveValue("Photo 1"));
  await user.click(button("Reject…"));
  await user.type(screen.getByLabelText(/Reason/), "Unclear");
  await user.click(button("Reject"));
  await waitFor(() => expect(screen.getByLabelText(/Caption/)).toHaveValue("Photo 2"));
  await user.keyboard("{Escape}");
  expect(await screen.findByRole("checkbox")).toBeChecked();
  expect(button("Approve 1")).toBeVisible();
  await user.click(screen.getByRole("button", { name: /Open.*Photo 2/ }));
  await user.click(button("Approve"));
  await screen.findByText("No photos or videos match these filters.");
  expect(screen.queryByRole("dialog")).toBeNull();
});
