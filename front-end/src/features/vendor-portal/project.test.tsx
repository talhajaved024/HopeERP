import { fireEvent, screen, waitFor } from "@testing-library/react";
import { pending } from "@/test/pending";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { IDEMPOTENCY_HEADER } from "@hope/shared";
import { renderWithQuery } from "@/test/render";
import { FamilyForm } from "./family-form";
import { Project } from "./project";

const base = "https://portal.test/bff/vendor-portal";
const path = "/projects/p/families";
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

it("hides send actions on a cancelled project, gives reasons and allows removal only before a decision", async () => {
  server.use(http.get(base + "/projects/p", () => HttpResponse.json({
    canSend: false, projectCode: "HP-1", title: "Pump", statusLabel: "Cancelled",
    media: [
      { id: "1", stage: "after", kind: "image", status: "approved" },
      { id: "2", stage: "before", kind: "image", status: "rejected", decisionNote: "Try again in daylight" },
      { id: "3", stage: "during", kind: "video", status: "failed", failure: "Can't read the video" },
    ],
    families: [{ id: "4", headOfFamily: "Family One", familyCount: 2, status: "rejected", decisionNote: "Already counted" }],
  })));
  renderWithQuery(<Project vendorId="v" id="p" />);
  await screen.findByText("This project was cancelled.");
  expect(screen.queryByRole("button", { name: /Before|Add family/ })).toBeNull();
  expect(screen.getByText("Approved")).toBeVisible();
  expect(screen.getAllByText("Not accepted")).toHaveLength(2);
  expect(screen.getByText("Try again in daylight")).toBeVisible();
  expect(screen.getByText("Already counted")).toBeVisible();
  expect(screen.getByText("Can't read the video")).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(1);
});

it("handles a double tap once and keeps the family key on retry until the form is reopened", async () => {
  const keys: (string | null)[] = [];
  const first = pending();
  server.use(http.post(base + path, async ({ request }) => {
    keys.push(request.headers.get(IDEMPOTENCY_HEADER));
    await first.promise;
    return HttpResponse.json({ title: "Check this", errors: [{ path: "headOfFamily", message: "Check the name" }] }, { status: 422 });
  }));
  const user = userEvent.setup();
  const open = () => renderWithQuery(<FamilyForm path={path} refresh={() => {}} close={() => {}} />);
  const form = open();
  const name = () => screen.getByLabelText(/Head of family/);
  const send = () => screen.getByRole("button", { name: "Send family" });
  await user.type(name(), "Family One");
  fireEvent.submit(send().closest("form")!);
  fireEvent.submit(send().closest("form")!);
  await waitFor(() => expect(keys).toHaveLength(1));
  first.resolve();
  await screen.findByText("Check the name");
  await user.click(send());
  await waitFor(() => expect(keys).toHaveLength(2));
  form.unmount();
  open();
  await user.type(name(), "Family Two");
  await user.click(send());
  await screen.findByText("Check the name");
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});
