import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LookupsProvider } from "@/components/shell/lookups-context";
import { TEST_LOOKUPS } from "@/test/lookups";
import { normalizeUserFilters, userKeys } from "../api";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { AdminUser, MeResponse } from "@hope/shared";
import { toast } from "@/components/ui/toaster";
import { SessionProvider } from "@/components/shell/session-context";
import { renderWithQuery } from "@/test/render";
import { UsersView } from "./users-view";

vi.mock("@/components/ui/toaster", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/lazy-forms", async () => ({
  NewUserSheet: () => null,
  EditUserSheet: () => null,
  ResetPasswordDialog: (await import("./reset-password-dialog")).ResetPasswordDialog,
}));
const endpoint = "https://portal.test/bff/admin/users";
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
});
afterAll(() => server.close());
const at = "2026-12-16T10:00:00Z";
const account: AdminUser = {
  id: "u2",
  email: "sara@example.org",
  fullName: "Sara Ahmed",
  role: "finance",
  roleLabel: "Finance",
  avatarUrl: null,
  impersonable: true,
  isActive: true,
  invitation: null,
  mfaEnrolled: false,
  lockedUntil: null,
  lastLoginAt: null,
  createdAt: at,
  updatedAt: at,
};
function usersView(readOnly = false) {
  const session: MeResponse = {
    user: {
      id: "s",
      email: "manager@example.org",
      fullName: "Manager",
      role: "admin",
      roleLabel: "Manager Operations",
      avatarUrl: null,
      mfa: true,
    },
    permissions: ["users:manage"],
    dataScope: "own",
    ...(readOnly ? { viewAs: { id: "v", canWrite: false, expiresAt: at } } : {}),
  };
  return (
    <SessionProvider session={session}>
      <NuqsTestingAdapter hasMemory>
        <UsersView />
      </NuqsTestingAdapter>
    </SessionProvider>
  );
}

it("keeps server-rendered actions disabled until hydration attaches their handlers", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(userKeys.page(normalizeUserFilters({}), null), { data: [account], nextCursor: null });
  const view = (
    <QueryClientProvider client={client}>
      <LookupsProvider lookups={TEST_LOOKUPS}>{usersView()}</LookupsProvider>
    </QueryClientProvider>
  );
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(view);
  const invite = within(container).getByRole("button", { name: "Invite user" });
  const menu = () => within(container).getByRole("button", { name: "Actions for Sara Ahmed" });
  expect(invite).toBeDisabled();
  expect(menu()).toBeDisabled();
  render(view, { container, hydrate: true });
  expect(invite).toBeEnabled();
  expect(menu()).toBeEnabled();
  await userEvent.setup({ delay: null }).click(menu());
  expect(await screen.findByRole("menuitem", { name: "Edit" })).toBeVisible();
});

function show(status: "pending" | "expired" | null, readOnly = false, isActive = true) {
  const row = { ...account, isActive, invitation: status ? { status, sentAt: at, expiresAt: at } : null };
  server.use(http.get(endpoint, () => HttpResponse.json({ data: [row], nextCursor: null })));
  renderWithQuery(usersView(readOnly));
  return userEvent.setup({ delay: null });
}
async function actions(status: "pending" | "expired" | null, active = true) {
  const user = show(status, false, active);
  await user.click(await screen.findByRole("button", { name: "Actions for Sara Ahmed" }));
  return user;
}
it.each(["pending", "expired"] as const)(
  "shows only applicable actions for a %s invitation and resends without a body",
  async (status) => {
    const sent = vi.fn();
    server.use(
      http.post(endpoint + "/u2/resend-invite", async ({ request }) => {
        sent(await request.text());
        return HttpResponse.json(account);
      }),
    );
    const user = await actions(status);
    expect(screen.getByText(status === "pending" ? "Invited" : "Invitation expired")).toHaveAttribute(
      "title",
      expect.stringContaining(new Date(at).toLocaleString()),
    );
    expect(screen.queryByRole("menuitem", { name: /Sessions|Reset|Impersonate|Sign out/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: /Deactivate/ })).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "Resend invitation" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("A new invitation was sent to sara@example.org"));
    expect(sent).toHaveBeenCalledExactlyOnceWith("");
  },
);
it("confirms a reset email for an accepted user without collecting or sending a password", async () => {
  const sent = vi.fn();
  server.use(
    http.post(endpoint + "/u2/reset-password", async ({ request }) => {
      sent(await request.text());
      return new HttpResponse(null, { status: 204 });
    }),
  );
  const user = await actions(null);
  expect(screen.queryByRole("menuitem", { name: "Resend invitation" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Sessions" })).toBeVisible();
  await user.click(screen.getByRole("menuitem", { name: "Reset password" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Send a password reset email?" });
  expect(dialog).toHaveTextContent(/Sara Ahmed will get an email/);
  expect(dialog.querySelector("input")).toBeNull();
  expect(sent).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Send email" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Password reset email sent to sara@example.org"));
  expect(sent).toHaveBeenCalledExactlyOnceWith("");
});
it.each(["resend-invite", "reset-password"])("surfaces a stale %s conflict", async (action) => {
  const resend = action === "resend-invite";
  const detail = "The user is inactive.";
  server.use(
    http.post(endpoint + "/u2/" + action, () =>
      HttpResponse.json({ type: "user-inactive", title: "Conflict", detail, status: 409 }, { status: 409 }),
    ),
  );
  const user = await actions(resend ? "pending" : null);
  await user.click(screen.getByRole("menuitem", { name: resend ? "Resend invitation" : "Reset password" }));
  if (!resend) await user.click(await screen.findByRole("button", { name: "Send email" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Conflict", { description: detail }));
});
it("withholds resend for an inactive user", async () => {
  await actions("expired", false);
  expect(screen.queryByRole("menuitem", { name: "Resend invitation" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: /Reactivate/ })).toBeVisible();
});
it("hides invitation controls in a read-only view", async () => {
  show("pending", true);
  expect(await screen.findByText("Invited")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Actions for|Invite user/ })).toBeNull();
});
