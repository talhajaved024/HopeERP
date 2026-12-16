import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DonorAuthApi from "@/features/donor-auth/api";
import { ApiError } from "@/lib/problem";
import { DonorForgotForm, DonorResetForm, DonorVerifyForm, timeLeft } from "@/features/donor-auth/components/donor-account-forms";

const checkMock = vi.fn<(body: { token: string; purpose: string }) => Promise<{ expiresAt: string }>>();
const resetMock = vi.fn<(body: { token: string; password: string }) => Promise<void>>();
const forgotMock = vi.fn<(email: string) => Promise<void>>();
vi.mock("@/features/donor-auth/api", async (original) => ({
  ...(await original<typeof DonorAuthApi>()),
  donorCheckLink: (body: { token: string; purpose: string }) => checkMock(body),
  donorResetPassword: (body: { token: string; password: string }) => resetMock(body),
  donorForgotPassword: (email: string) => forgotMock(email),
}));

const TOKEN = "t".repeat(43);
const gone = () =>
  new ApiError({ type: "https://api.hopeclub.org/problems/validation-failed", title: "Invalid", status: 422, errors: [{ path: "token", message: "This link is invalid or has expired" }] });
const inMs = (ms: number) => ({ expiresAt: new Date(Date.now() + ms).toISOString() });

beforeEach(() => {
  checkMock.mockReset();
  resetMock.mockReset();
  forgotMock.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("donor reset-password page", () => {
  it("says at once when the link is expired or already used, and shows no password field", async () => {
    checkMock.mockRejectedValueOnce(gone());
    render(<DonorResetForm token={TOKEN} />);

    expect(screen.getByRole("status")).toHaveTextContent("Checking your link");
    expect(await screen.findByText("This link has expired or was already used")).toBeInTheDocument();
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Request a new link" })).toHaveAttribute("href", "/donor/forgot-password");
    expect(checkMock).toHaveBeenCalledWith({ token: TOKEN, purpose: "reset" });
  });

  it("counts down while the link works, and replaces the form the moment the time is up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    checkMock.mockResolvedValueOnce(inMs(65_000));
    render(<DonorResetForm token={TOKEN} />);
    expect(await screen.findByText("1:05")).toBeInTheDocument();
    expect(screen.getByLabelText(/New password/)).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(66_000);
    });
    expect(screen.getByText("This link has expired or was already used")).toBeInTheDocument();
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument();
  });

  it("keeps the success message after the link's time is up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    checkMock.mockResolvedValueOnce(inMs(30_000));
    resetMock.mockResolvedValueOnce(undefined);
    render(<DonorResetForm token={TOKEN} />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(await screen.findByLabelText(/New password/), "a brand new passphrase 2026");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("Your password has been changed")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText("Your password has been changed")).toBeInTheDocument();
    expect(screen.queryByText("This link has expired or was already used")).not.toBeInTheDocument();
  });

  it("shows the form without a countdown when the check itself fails; the server then decides", async () => {
    checkMock.mockRejectedValueOnce(new ApiError({ type: "about:blank", title: "Too many requests", status: 429 }));
    render(<DonorResetForm token={TOKEN} />);
    expect(await screen.findByLabelText(/New password/)).toBeInTheDocument();
    expect(screen.queryByText(/This link works for another/)).not.toBeInTheDocument();
  });
});

describe("donor confirm-email page", () => {
  it("checks its link too, and says how long it still works", async () => {
    checkMock.mockResolvedValueOnce(inMs(23 * 3_600_000 + 12 * 60_000));
    const { unmount } = render(<DonorVerifyForm token={TOKEN} />);
    expect(await screen.findByText(/23 h 1[12] min/)).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(checkMock).toHaveBeenCalledWith({ token: TOKEN, purpose: "verify" });
    unmount();

    checkMock.mockRejectedValueOnce(gone());
    render(<DonorVerifyForm token={TOKEN} />);
    expect(await screen.findByText("This link has expired or was already used")).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });
});

describe("timeLeft", () => {
  it("shows minutes and seconds in the last hour, hours and minutes before that", () => {
    expect(timeLeft(299_500)).toBe("5:00");
    expect(timeLeft(65_000)).toBe("1:05");
    expect(timeLeft(0)).toBe("0:00");
    expect(timeLeft(24 * 3_600_000)).toBe("24 h 0 min");
  });
});

describe("donor forgot-password page", () => {
  it("gives one answer for every address, and does not claim a link was sent", async () => {
    forgotMock.mockResolvedValue(undefined);
    render(<DonorForgotForm />);
    await userEvent.type(screen.getByLabelText("Email"), "nobody@example.org");
    await userEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    const answer = await screen.findByRole("status");
    expect(answer).toHaveTextContent("Request received");
    expect(answer).toHaveTextContent("If nobody@example.org has a donor account, we have emailed it a reset link");
    expect(answer).toHaveTextContent("If no donor account uses this address, nothing was sent");
    expect(answer).not.toHaveTextContent("Check your inbox");
    expect(screen.getByRole("link", { name: "create a donor account" })).toHaveAttribute("href", "/donor/register");
    expect(forgotMock).toHaveBeenCalledWith("nobody@example.org");
  });
});
