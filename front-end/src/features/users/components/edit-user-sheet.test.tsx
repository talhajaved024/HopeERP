import { chooseOption } from "@/test/controls";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminUser, UserUpdate } from "@hope/shared";
import { ApiError } from "@/lib/problem";
import type * as UsersApi from "@/features/users/api";
import { renderWithQuery } from "@/test/render";
import { EditUserSheet } from "@/features/users/components/edit-user-sheet";

const updateUserMock = vi.fn<(id: string, body: UserUpdate) => Promise<AdminUser>>();
vi.mock("@/features/users/api", async (importOriginal) => ({
  ...(await importOriginal<typeof UsersApi>()),
  updateUser: (id: string, body: UserUpdate) => updateUserMock(id, body),
}));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/components/ui/toaster", () => ({ toast: toastMock }));

const USER: AdminUser = {
  id: "u1",
  email: "amina@hopeclub.org",
  fullName: "Amina Admin",
  role: "admin",
  roleLabel: "Manager Operations",
  assistantSince: null,
  canBeAssistant: false,
  avatarUrl: null,
  impersonable: false,
  invitation: null,
  isActive: true,
  mfaEnrolled: true,
  lockedUntil: null,
  lastLoginAt: "2026-11-23T08:00:00.000Z",
  createdAt: "2026-01-01T08:00:00.000Z",
  updatedAt: "2026-01-01T08:00:00.000Z",
};
const OTHER: AdminUser = { ...USER, id: "u2", email: "vera@hopeclub.org", fullName: "Vera Viewer", role: "viewer", roleLabel: "Viewer", mfaEnrolled: false };

function setup(target: AdminUser, isSelf: boolean) {
  const onOpenChange = vi.fn();
  renderWithQuery(<EditUserSheet user={target} isSelf={isSelf} onOpenChange={onOpenChange} />);
  return { user: userEvent.setup({ delay: null }), onOpenChange };
}

beforeEach(() => {
  updateUserMock.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
});

describe("EditUserSheet — own account", () => {
  it("disables the role and status controls and explains why", () => {
    setup(USER, true);

    expect(screen.getByLabelText(/^Role/)).toBeDisabled();
    expect(screen.getByRole("switch", { name: /Account status/ })).toBeDisabled();
    expect(screen.getByText("This is your own account")).toBeInTheDocument();
    expect(screen.getByText(/can't change your own role or deactivate yourself/)).toBeInTheDocument();
    expect(screen.getAllByText("Locked for your own account.")).toHaveLength(2);
    expect(screen.getByLabelText(/^Full name/)).toBeEnabled();
  });

  it("still lets you rename yourself, sending only the name", async () => {
    updateUserMock.mockResolvedValueOnce({ ...USER, fullName: "Amina A. Admin" });
    const { user, onOpenChange } = setup(USER, true);

    await user.clear(screen.getByLabelText(/^Full name/));
    await user.type(screen.getByLabelText(/^Full name/), "Amina A. Admin");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(updateUserMock).toHaveBeenCalledExactlyOnceWith("u1", { fullName: "Amina A. Admin" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

describe("EditUserSheet — another user", () => {
  it("keeps the controls enabled", () => {
    setup(OTHER, false);
    expect(screen.getByLabelText(/^Role/)).toBeEnabled();
    expect(screen.getByRole("switch", { name: /Account status/ })).toBeEnabled();
    expect(screen.queryByText("This is your own account")).not.toBeInTheDocument();
  });

  it("asks for confirmation before changing a role", async () => {
    updateUserMock.mockResolvedValueOnce({ ...OTHER, role: "finance" });
    const { user, onOpenChange } = setup(OTHER, false);

    await chooseOption(user, screen.getByLabelText(/^Role/), "finance");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("heading", { name: "Change role to Finance?" })).toBeInTheDocument();
    expect(screen.getByText(/signed out everywhere/)).toBeInTheDocument();
    expect(screen.getByText(/set up an authenticator app at the next sign-in/)).toBeInTheDocument();
    expect(updateUserMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Change role" }));
    await waitFor(() => expect(updateUserMock).toHaveBeenCalledExactlyOnceWith("u2", { role: "finance" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("asks for confirmation before deactivating, and cancelling sends nothing", async () => {
    const { user } = setup({ ...OTHER, assistantSince: USER.createdAt }, false);
    await user.click(screen.getByLabelText(/^Role/));
    expect(await screen.findByRole("option", { name: "Viewer" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Assistant Manager" })).toBeNull();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("switch", { name: /Account status/ }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("heading", { name: "Deactivate Vera Viewer?" })).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Their appointment as Assistant Manager ends.");
    await user.click(screen.getAllByRole("button", { name: "Cancel" }).at(-1) as HTMLElement);

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Deactivate Vera Viewer?" })).not.toBeInTheDocument());
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("closes without a request when nothing changed", async () => {
    const { user, onOpenChange } = setup(OTHER, false);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("shows the API's 403 detail when the server refuses the change", async () => {
    updateUserMock.mockRejectedValueOnce(
      new ApiError({
        type: "https://api.hopeclub.org/problems/forbidden",
        title: "Forbidden",
        status: 403,
        detail: "You cannot change your own role.",
      }),
    );
    const { user } = setup(OTHER, false);
    await chooseOption(user, screen.getByLabelText(/^Role/), "project_manager");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await user.click(await screen.findByRole("button", { name: "Change role" }));

    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith("Forbidden", { description: "You cannot change your own role." }),
    );
  });
});
