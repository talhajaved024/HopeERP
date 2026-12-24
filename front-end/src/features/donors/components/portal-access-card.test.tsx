import { chooseOption } from "@/test/controls";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { DonorLinkRequest, DonorPortalAccess, MeResponse } from "@hope/shared";
import { toast } from "@/components/ui/toaster";
import { SessionProvider } from "@/components/shell/session-context";
import { renderWithQuery } from "@/test/render";
import { PortalAccessCard } from "./portal-access-card";
import { PortalRequestsLink } from "./portal-requests-link";
import { PortalRequestsView } from "./portal-requests-view";

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const endpoint = "https://portal.test/bff/donors/d1/portal-access";
const at = "2026-12-16T08:00:00Z";
const request: DonorLinkRequest = {
  id: "r1",
  donorId: "d1",
  donorName: "Ali",
  donorCode: "DN-000001",
  requestedName: "Ali Khan",
  requestedEmail: "ali@example.org",
  signInMethod: "google",
  status: "pending",
  createdAt: at,
  decidedAt: null,
  decidedByName: null,
  decisionNote: null,
};
function show(access: Partial<DonorPortalAccess> = {}, readOnly = false) {
  const session: MeResponse = {
    user: {
      id: "s",
      email: "staff@example.org",
      fullName: "Staff",
      role: "finance",
      roleLabel: "Finance",
      avatarUrl: null,
      mfa: true,
    },
    permissions: ["donors:read", "donors:write"],
    dataScope: "own",
    ...(readOnly ? { viewAs: { id: "v", canWrite: false, expiresAt: at } } : {}),
  };
  const response: DonorPortalAccess = {
    status: "none",
    code: null,
    account: null,
    pendingRequests: [],
    canManage: true,
    ...access,
  };
  const get = vi.fn(() => HttpResponse.json(response));
  server.use(http.get(endpoint, get));
  renderWithQuery(
    <SessionProvider session={session}>
      <PortalAccessCard id="d1" />
    </SessionProvider>,
  );
  return get;
}
it.each([true, false])("hides all actions without management rights or in a read-only view (%s)", async (readOnly) => {
  show({ canManage: readOnly, status: "pending", pendingRequests: [request] }, readOnly);
  expect(await screen.findByText("Ali Khan")).toBeVisible();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
});
it("keeps the issued code only until the dialog closes and copies the message", async () => {
  const user = userEvent.setup();
  server.use(
    http.post(endpoint + "/code", () =>
      HttpResponse.json(
        {
          donorCode: request.donorCode,
          code: "ABCD-EFGH",
          fullName: "Ali",
          expiresAt: at,
          resetsExistingAccount: false,
        },
        { status: 201 },
      ),
    ),
  );
  const get = show();
  await user.click(await screen.findByText("Give setup code"));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Give setup code" }));
  expect(await screen.findByText("ABCD-EFGH")).toBeVisible();
  await user.click(screen.getByText("Copy message"));
  expect(await navigator.clipboard.readText()).toContain(
    "DN-000001 and your setup code is ABCD-EFGH. Open https://portal.test/donor/setup",
  );
  await user.click(screen.getByText("Done"));
  expect(screen.queryByText(/ABCD-EFGH/)).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
});
it("warns before a password reset, shows a hidden issuer and cancels the live code", async () => {
  const user = userEvent.setup();
  const revoke = vi.fn(() => new HttpResponse(null, { status: 204 }));
  server.use(http.post(endpoint + "/code/revoke", revoke));
  show({
    status: "active",
    account: {
      createdAt: at,
      isActive: true,
      lastLoginAt: null,
      hasPassword: true,
      google: false,
      setUpWithCode: true,
      email: null,
    },
    code: { createdAt: at, createdByName: null, expiresAt: at, attemptsLeft: 3 },
  });
  await user.click(await screen.findByText("New setup code"));
  expect(screen.getByRole("dialog")).toHaveTextContent("signs them out");
  await user.click(screen.getByText("Back"));
  expect(screen.getByText(/by —/)).toBeVisible();
  await user.click(screen.getByText("Cancel code"));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel code" }));
  await waitFor(() => expect(revoke).toHaveBeenCalledOnce());
});
it.each(["Confirm", "Reject"])("sends %s and refreshes the donor", async (label) => {
  const user = userEvent.setup();
  const received = vi.fn();
  server.use(
    http.post("https://portal.test/bff/donor-link-requests/r1/" + label.toLowerCase(), async ({ request: req }) => {
      received(await req.text());
      return HttpResponse.json(request);
    }),
  );
  const get = show({ status: "pending", pendingRequests: [request] });
  await user.click(await screen.findByText(label));
  const modal = within(screen.getByRole("dialog"));
  if (label === "Reject") await user.type(modal.getByLabelText(/Note/), "Please call");
  await user.click(modal.getByRole("button", { name: label }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(received).toHaveBeenCalledWith(label === "Reject" ? JSON.stringify({ note: "Please call" }) : "");
});
it("links the pending count and donor, pages by cursor and resets when filtering", async () => {
  const user = userEvent.setup();
  const requests = vi.fn();
  server.use(
    http.get("https://portal.test/bff/donor-link-requests", ({ request: req }) => {
      const params = new URL(req.url).searchParams;
      requests(Object.fromEntries(params));
      return HttpResponse.json({ data: params.get("status") === "pending" ? [request] : [], nextCursor: "next" });
    }),
  );
  renderWithQuery(
    <NuqsTestingAdapter hasMemory>
      <PortalRequestsLink />
      <PortalRequestsView />
    </NuqsTestingAdapter>,
  );
  expect(await screen.findByRole("link", { name: "Portal requests (1+)" })).toHaveAttribute(
    "href",
    "/donors/link-requests",
  );
  expect(screen.getByRole("link", { name: /Ali/ })).toHaveAttribute("href", "/donors/d1");
  await user.click(screen.getByRole("button", { name: /Next/ }));
  await waitFor(() => expect(requests).toHaveBeenCalledWith({ status: "pending", cursor: "next", limit: "20" }));
  await chooseOption(user, screen.getByRole("combobox"), "confirmed");
  expect(await screen.findByText("No portal requests")).toBeVisible();
  expect(requests).toHaveBeenLastCalledWith({ status: "confirmed", limit: "20" });
});

it.each([404, 409])("refreshes stale requests after a %s", async (status) => {
  const user = userEvent.setup();
  const notify = vi.spyOn(toast, "error").mockReturnValue("test");
  const detail = "This request has already been decided";
  server.use(
    http.post("https://portal.test/bff/donor-link-requests/r1/confirm", () =>
      HttpResponse.json({ status, title: "Request unavailable", detail }, { status }),
    ),
  );
  const get = show({ status: "pending", pendingRequests: [request] });
  await user.click(await screen.findByText("Confirm"));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(notify).toHaveBeenCalledWith("Request unavailable", { description: detail });
});
