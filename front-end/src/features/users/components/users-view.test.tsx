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
  EditUserSheet: (await import("./edit-user-sheet")).EditUserSheet,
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
  assistantSince: null,
  canBeAssistant: false,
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
    dataScope: "all",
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
    expect(screen.queryByRole("menuitem", { name: /Sessions|Reset|Impersonate|Sign out/i })).toBeNull();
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
  await user.click(screen.getByRole("menuitem", { name: resetLabel }));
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
  await user.click(screen.getByRole("menuitem", { name: resend ? "Resend invitation" : resetLabel }));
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

const resetLabel = "Send password reset email";
const self = {
  ...account,
  id: "s",
  email: "manager@example.org",
  fullName: "Manager",
  role: "admin",
  roleLabel: "Manager Operations",
  impersonable: false,
} satisfies AdminUser;

it("appoints and removes an assistant without changing the person's role or offering it in the filter", async () => {
  const row = { ...account, canBeAssistant: true };
  const saved = vi.fn();
  server.use(
    http.get(endpoint, () => HttpResponse.json({ data: [row], nextCursor: null })),
    http.patch(endpoint + "/u2", async ({ request }) => {
      const body = await request.json() as { assistantManager: boolean };
      saved(body);
      row.assistantSince = body.assistantManager ? at : null;
      return HttpResponse.json(row);
    }),
  );
  const user = userEvent.setup({ delay: null });
  renderWithQuery(usersView());
  const menu = () => screen.findByRole("button", { name: "Actions for Sara Ahmed" });
  expect(normalizeUserFilters({ role: "assistant_manager" }).role).toBe("");
  await user.click(await menu());
  await user.click(screen.getByRole("menuitem", { name: "Appoint as Assistant Manager" }));
  const appoint = await screen.findByRole("alertdialog", { name: "Make Sara Ahmed an Assistant Manager?" });
  expect(appoint).toHaveTextContent("except manage staff accounts. They keep their own role, Finance, and are signed out now");
  expect(saved).not.toHaveBeenCalled();
  await user.click(within(appoint).getByRole("button", { name: "Appoint" }));
  expect(await screen.findByText("Assistant Manager")).toBeVisible();
  expect(saved).toHaveBeenCalledExactlyOnceWith({ assistantManager: true });
  await user.click(screen.getByRole("combobox", { name: "Filter by role" }));
  expect(await screen.findByRole("option", { name: "All roles" })).toBeVisible();
  expect(screen.queryByRole("option", { name: "Assistant Manager" })).toBeNull();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("row", { name: /Sara Ahmed/ })).toHaveTextContent("Finance");
  await user.click(await menu());
  await user.click(screen.getByRole("menuitem", { name: "Remove as Assistant Manager" }));
  const remove = await screen.findByRole("alertdialog", { name: "Remove Sara Ahmed as Assistant Manager?" });
  expect(remove).toHaveTextContent("They go back to their own role, Finance, and are signed out now.");
  await user.click(within(remove).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(screen.queryByText("Assistant Manager")).toBeNull());
  expect(saved).toHaveBeenLastCalledWith({ assistantManager: false });
});

it("shows a stale appointment error in the confirmation and clears it on cancel", async () => {
  const row = { ...account, canBeAssistant: true };
  server.use(
    http.get(endpoint, () => HttpResponse.json({ data: [row], nextCursor: null })),
    http.patch(endpoint + "/u2", () => HttpResponse.json({
      title: "Validation failed", type: "validation-failed", status: 422,
      errors: [{ path: "assistantManager", message: "Activate this account first" }],
    }, { status: 422 })),
  );
  const user = userEvent.setup({ delay: null });
  renderWithQuery(usersView());
  await user.click(await screen.findByRole("button", { name: "Actions for Sara Ahmed" }));
  await user.click(screen.getByRole("menuitem", { name: /Appoint/ }));
  await user.click(await screen.findByRole("button", { name: "Appoint" }));
  expect(await within(screen.getByRole("alertdialog")).findByRole("alert")).toHaveTextContent("Activate this account first");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it.each([account, { ...self, canBeAssistant: true }])("hides appointment actions for $fullName when ineligible or self", async (row) => {
  server.use(http.get(endpoint, () => HttpResponse.json({ data: [row], nextCursor: null })));
  renderWithQuery(usersView());
  await userEvent.setup({ delay: null }).click(await screen.findByRole("button", { name: "Actions for " + row.fullName }));
  expect(screen.queryByRole("menuitem", { name: /Assistant Manager/ })).toBeNull();
});

it.each([
  { target: self, edit: false },
  { target: self, edit: true },
  { target: account, edit: true },
])("sends a reset link for $target.fullName with the correct session wording (edit=$edit)", async ({ target, edit }) => {
  const sent = vi.fn();
  const own = target.id === self.id;
  server.use(
    http.get(endpoint, () => HttpResponse.json({ data: [target], nextCursor: null })),
    http.post(endpoint + "/" + target.id + "/reset-password", async ({ request }) => {
      sent(await request.text());
      return new HttpResponse(null, { status: 204 });
    }),
  );
  renderWithQuery(usersView());
  const user = userEvent.setup({ delay: null });
  const trigger = "Actions for " + target.fullName;
  await user.click(await screen.findByRole("button", { name: trigger }));
  await user.click(screen.getByRole("menuitem", { name: edit ? "Edit" : resetLabel }));
  if (edit) {
    expect(await screen.findByRole("heading", { name: "Password" })).toBeVisible();
    expect(screen.getByText("Send a link to " + target.email + " to choose a new password.")).toBeVisible();
    await user.type(screen.getByLabelText(/^Full name/), " Draft");
    await user.click(screen.getByRole("button", { name: resetLabel }));
  }
  const dialog = await screen.findByRole("alertdialog", {
    name: own ? "Send yourself a password reset email?" : "Send a password reset email?",
  });
  expect(dialog).toHaveTextContent(
    own
      ? "We'll email a link to manager@example.org. You stay signed in until you use it; choosing a new password signs you out on every device."
      : "Sara Ahmed will get an email with a link to choose a new password, and will be signed out on every device now.",
  );
  expect(dialog.querySelector("input")).toBeNull();
  expect(sent).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Send email" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(sent).toHaveBeenCalledExactlyOnceWith("");
  expect(toast.success).toHaveBeenCalledWith(
    own ? "Reset link sent to manager@example.org. Check your inbox." : "Password reset email sent to sara@example.org",
  );
  if (edit) {
    expect(screen.getByRole("form", { name: "Edit user" })).toBeVisible();
    expect(screen.getByLabelText(/^Full name/)).toHaveValue(target.fullName + " Draft");
  } else {
    expect(screen.getByRole("button", { name: trigger })).toBeEnabled();
  }
});

it.each([
  { status: "pending", active: true },
  { status: "expired", active: true },
  { status: null, active: false },
] as const)("omits reset from the menu and sheet for invitation=$status, active=$active", async ({ status, active }) => {
  const user = await actions(status, active);
  expect(screen.queryByRole("menuitem", { name: resetLabel })).toBeNull();
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  expect(await screen.findByRole("form", { name: "Edit user" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Password" })).toBeNull();
  expect(screen.queryByRole("button", { name: resetLabel })).toBeNull();
});

it.each([
  { status: 409, type: "invitation-pending", title: "Invitation not accepted yet", detail: "Send the invitation again instead." },
  { status: 429, type: "rate-limited", title: "Too many requests", detail: "Please wait before sending again." },
])("surfaces the API message for $type on reset", async (problem) => {
  server.use(http.post(endpoint + "/u2/reset-password", () => HttpResponse.json(problem, { status: problem.status })));
  const user = await actions(null);
  await user.click(screen.getByRole("menuitem", { name: resetLabel }));
  await user.click(await screen.findByRole("button", { name: "Send email" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(problem.title, { description: problem.detail }));
  expect(toast.success).not.toHaveBeenCalled();
});
