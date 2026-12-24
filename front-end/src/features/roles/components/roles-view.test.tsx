import { chooseOption } from "@/test/controls";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeResponse, RoleSummary } from "@hope/shared";
import { SessionProvider } from "@/components/shell/session-context";
import { renderWithQuery } from "@/test/render";
import { RolesView } from "@/features/roles/components/roles-view";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const api = {
  fetchRoles: vi.fn<() => Promise<RoleSummary[]>>(),
  updateRoleScope: vi.fn<(code: string, body: { dataScope: string }) => Promise<RoleSummary>>(),
};
vi.mock("@/features/roles/api", () => ({
  rolesKey: ["admin-roles"],
  fetchRoles: () => api.fetchRoles(),
  updateRoleScope: (code: string, body: { dataScope: string }) => api.updateRoleScope(code, body),
}));

const role = (overrides: Partial<RoleSummary>): RoleSummary => ({
  code: "admin",
  label: "Manager Operations",
  description: "Runs day-to-day operations.",
  isSuper: false,
  mfaRequired: true,
  dataScope: "own",
  permissions: ["users:manage", "audit:read"],
  activeUsers: 2,
  ...overrides,
});

const ROLES: RoleSummary[] = [
  role({ code: "super_admin", label: "Super admin", isSuper: true, dataScope: "all", activeUsers: 1 }),
  role({}),
  role({ code: "project_manager", label: "Project manager", dataScope: "role", permissions: ["donors:read"] }),
  role({ code: "finance", label: "Finance", permissions: ["donors:read"], activeUsers: 1 }),
];

const session = (viewAs?: MeResponse["viewAs"]): MeResponse => ({
  user: { id: "s1", email: "owner@hopeclub.org", fullName: "Sam Super", role: "super_admin", roleLabel: "Super admin", avatarUrl: null, mfa: true },
  permissions: ["roles:manage"],
  dataScope: "all",
  ...(viewAs ? { viewAs } : {}),
});

const show = (viewAs?: MeResponse["viewAs"]) =>
  renderWithQuery(
    <SessionProvider session={session(viewAs)}>
      <RolesView />
    </SessionProvider>,
  );

beforeEach(() => {
  refresh.mockReset();
  for (const fn of Object.values(api)) fn.mockReset();
  api.fetchRoles.mockResolvedValue(ROLES);
});

describe("Admin → Roles", () => {
  it("lists every role with what it sees; the super admin's setting cannot be changed", async () => {
    show();
    const superRow = await screen.findByRole("row", { name: /Super admin/ });
    expect(within(superRow).getByText("All records")).toBeInTheDocument();
    expect(within(superRow).queryByRole("combobox")).not.toBeInTheDocument();

    const manager = screen.getByRole("row", { name: /Manager Operations/ });
    expect(within(manager).getByRole("combobox", { name: "Records Manager Operations sees" })).toHaveValue("own");
    expect(manager).toHaveTextContent("2 accounts");
  });

  it("asks before changing a role, explains the effect, then saves", async () => {
    api.updateRoleScope.mockResolvedValue(role({ dataScope: "all" }));
    show();
    const user = userEvent.setup({ delay: null });

    const select = await screen.findByRole("combobox", { name: "Records Manager Operations sees" });
    await chooseOption(user, select, "all");
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("2 accounts with this role will see every donor's contact details");
    // A role that manages users can also open views of other portals once it sees all.
    expect(dialog).toHaveTextContent("read-only view of other users' portals");
    expect(api.updateRoleScope).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Show all records" }));
    await waitFor(() => expect(api.updateRoleScope).toHaveBeenCalledWith("admin", { dataScope: "all" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(refresh).toHaveBeenCalled();
  });

  it.each([
    ["role", "Manager Operations", "admin", "Share within the role", "2 accounts with this role will see the donors and donations added by anyone with this role"],
    ["own", "Project manager", "project_manager", "Show own records only", "only the donors they added"],
  ] as const)("saves %s only after confirming its effect", async (dataScope, label, code, button, copy) => {
    api.updateRoleScope.mockResolvedValue(role({ dataScope, label, code }));
    show();
    const user = userEvent.setup({ delay: null });
    const select = await screen.findByRole("combobox", { name: `Records ${label} sees` });
    await user.click(select);
    expect(screen.getByRole("option", { name: "Shared within the role" })).toHaveAttribute("data-option", "role");
    await user.keyboard("{Escape}");
    expect(select).toHaveValue(dataScope === "own" ? "role" : "own");
    await chooseOption(user, select, dataScope);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent(copy);
    expect(api.updateRoleScope).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: button }));
    await waitFor(() => expect(api.updateRoleScope).toHaveBeenCalledExactlyOnceWith(code, { dataScope }));
  });

  it("changes nothing when the confirmation is cancelled", async () => {
    show();
    const user = userEvent.setup({ delay: null });
    await chooseOption(user, await screen.findByRole("combobox", { name: "Records Finance sees" }), "all");
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    expect(api.updateRoleScope).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox", { name: "Records Finance sees" })).toHaveValue("own");
  });

  it("shows the settings without controls in a read-only view", async () => {
    show({ id: "v1", expiresAt: "2026-12-04T10:00:00.000Z", canWrite: false });
    await screen.findByRole("row", { name: /Finance/ });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});
