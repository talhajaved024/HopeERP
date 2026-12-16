import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangePassword } from "@hope/shared";
import { ApiError } from "@/lib/problem";
import { ChangePasswordDialog } from "@/features/auth/components/change-password-dialog";

const changePasswordMock = vi.fn<(body: ChangePassword) => Promise<void>>();
vi.mock("@/features/auth/api", () => ({ changePassword: (body: ChangePassword) => changePasswordMock(body) }));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/components/ui/toaster", () => ({ toast: toastMock }));

const CURRENT = "old-password-123";
const NEXT = "brand-new-password-456";

function setup() {
  const onOpenChange = vi.fn();
  render(<ChangePasswordDialog open onOpenChange={onOpenChange} />);
  return { user: userEvent.setup({ delay: null }), onOpenChange };
}

async function fill(user: ReturnType<typeof userEvent.setup>, current: string, next: string, confirm: string) {
  if (current) await user.type(screen.getByLabelText(/^Current password/), current);
  if (next) await user.type(screen.getByLabelText(/^New password/), next);
  if (confirm) await user.type(screen.getByLabelText(/^Confirm new password/), confirm);
  await user.click(screen.getByRole("button", { name: "Change password" }));
}

beforeEach(() => {
  changePasswordMock.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
});

describe("ChangePasswordDialog", () => {
  it("validates locally: required, length, different from current, and matching confirmation", async () => {
    const { user } = setup();
    await fill(user, "", "short", "");
    expect(await screen.findByText("Enter your current password")).toBeInTheDocument();
    expect(screen.getByText("Use at least 12 characters")).toBeInTheDocument();
    expect(changePasswordMock).not.toHaveBeenCalled();
  });

  it("rejects a confirmation that does not match (UI-only check)", async () => {
    const { user } = setup();
    await fill(user, CURRENT, NEXT, `${NEXT}x`);
    expect(await screen.findByText("The passwords do not match")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Confirm new password/)).toHaveAttribute("aria-invalid", "true");
    expect(changePasswordMock).not.toHaveBeenCalled();
  });

  it("rejects re-using the current password", async () => {
    const { user } = setup();
    await fill(user, CURRENT, CURRENT, CURRENT);
    expect(await screen.findByText("Choose a password different from the current one")).toBeInTheDocument();
    expect(changePasswordMock).not.toHaveBeenCalled();
  });

  it("sends only currentPassword and newPassword, then toasts and closes", async () => {
    changePasswordMock.mockResolvedValueOnce(undefined);
    const { user, onOpenChange } = setup();
    await fill(user, CURRENT, NEXT, NEXT);

    await waitFor(() =>
      expect(changePasswordMock).toHaveBeenCalledExactlyOnceWith({ currentPassword: CURRENT, newPassword: NEXT }),
    );
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(toastMock.success).toHaveBeenCalledWith("Password changed", expect.any(Object));
  });

  it("maps errors[].path from a 422 onto the matching fields", async () => {
    changePasswordMock.mockRejectedValueOnce(
      new ApiError({
        type: "https://api.hopeclub.org/problems/validation-failed",
        title: "Validation failed",
        status: 422,
        errors: [
          { path: "currentPassword", message: "The current password is incorrect" },
          { path: "newPassword", message: "This password has appeared in a data breach" },
        ],
      }),
    );
    const { user, onOpenChange } = setup();
    await fill(user, CURRENT, NEXT, NEXT);

    expect(await screen.findByText("The current password is incorrect")).toBeInTheDocument();
    expect(screen.getByText("This password has appeared in a data breach")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Current password/)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/^New password/)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/^Confirm new password/)).not.toHaveAttribute("aria-invalid");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("falls back to a toast when the problem has no field errors", async () => {
    changePasswordMock.mockRejectedValueOnce(
      new ApiError({ type: "https://api.hopeclub.org/problems/rate-limited", title: "Too many requests", status: 429 }, 30),
    );
    const { user, onOpenChange } = setup();
    await fill(user, CURRENT, NEXT, NEXT);

    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith("Too many requests", { description: "Try again in 30 seconds." }),
    );
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
