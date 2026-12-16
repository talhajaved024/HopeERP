import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as AuthApi from "@/features/auth/api";
import { ApiError } from "@/lib/problem";
import { renderWithQuery } from "@/test/render";
import { NewPasswordForm } from "@/features/auth/components/reset-password-forms";

const checkMock = vi.fn<(token: string) => Promise<{ expiresAt: string }>>();
const resetMock = vi.fn<(body: { token: string; password: string }) => Promise<void>>();
vi.mock("@/features/auth/api", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  checkResetToken: (token: string) => checkMock(token),
  resetPassword: (body: { token: string; password: string }) => resetMock(body),
}));

const TOKEN = "t".repeat(43);
const expired422 = () =>
  new ApiError({ type: "https://api.hopeclub.org/problems/validation-failed", title: "Invalid", status: 422, errors: [{ path: "token", message: "This reset link is invalid or has expired" }] });

beforeEach(() => {
  checkMock.mockReset();
  resetMock.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("NewPasswordForm", () => {
  it("says at once when the link is expired or already used", async () => {
    checkMock.mockRejectedValueOnce(expired422());
    renderWithQuery(<NewPasswordForm token={TOKEN} />);
    expect(await screen.findByText("This link has expired")).toBeInTheDocument();
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Request a new link" })).toHaveAttribute("href", "/reset-password");
  });

  it("counts down while the link works, and switches to expired when it runs out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    checkMock.mockResolvedValueOnce({ expiresAt: new Date(Date.now() + 65_000).toISOString() });
    renderWithQuery(<NewPasswordForm token={TOKEN} />);
    expect(await screen.findByText("1:05")).toBeInTheDocument();
    expect(screen.getByLabelText(/New password/)).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(66_000);
    });
    expect(screen.getByText("This link has expired")).toBeInTheDocument();
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument();
  });

  it("keeps the success message after the link's time is up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    checkMock.mockResolvedValueOnce({ expiresAt: new Date(Date.now() + 30_000).toISOString() });
    resetMock.mockResolvedValueOnce(undefined);
    renderWithQuery(<NewPasswordForm token={TOKEN} />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(await screen.findByLabelText(/^New password/), "a brand new passphrase 2026");
    await user.type(screen.getByLabelText(/^Confirm new password/), "a brand new passphrase 2026");
    await user.click(screen.getByRole("button", { name: "Set new password" }));
    expect(await screen.findByText("Password updated")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText("Password updated")).toBeInTheDocument();
    expect(screen.queryByText("This link has expired")).not.toBeInTheDocument();
  });

  it("does not call a link expired when it simply could not be checked", async () => {
    checkMock.mockRejectedValueOnce(new ApiError({ type: "about:blank", title: "Too many requests", status: 429 }));
    renderWithQuery(<NewPasswordForm token={TOKEN} />);
    await waitFor(() => expect(screen.getByLabelText(/^New password/)).toBeInTheDocument());
    expect(screen.queryByText("This link has expired")).not.toBeInTheDocument();
  });
});
