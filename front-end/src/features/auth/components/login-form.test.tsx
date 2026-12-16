import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginResponse, Problem } from "@hope/shared";
import { ApiError } from "@/lib/problem";
import { LoginForm } from "@/features/auth/components/login-form";
import { clearPendingMfa, getPendingMfa } from "@/features/auth/mfa-ticket";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const loginMock = vi.fn<(body: { email: string; password: string }) => Promise<LoginResponse>>();
vi.mock("@/features/auth/api", () => ({ login: (body: { email: string; password: string }) => loginMock(body) }));

const USER = { id: "u1", email: "viewer@hopeclub.org", fullName: "Vera Viewer", role: "viewer", roleLabel: "Viewer", avatarUrl: null, mfa: false } as const;
const TICKET = "ticket-0123456789abcdefghij";

function problem(status: number, slug: string): Problem {
  return { type: `https://api.hopeclub.org/problems/${slug}`, title: "x", status };
}

async function fillAndSubmit(email = "Viewer@HopeClub.org ", password = "correct horse battery") {
  const user = userEvent.setup({ delay: null });
  await user.type(screen.getByLabelText("Email"), email);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  loginMock.mockReset();
  clearPendingMfa();
});

describe("LoginForm", () => {
  it("validates with the shared schema before calling the API", async () => {
    render(<LoginForm />);
    await userEvent.setup({ delay: null }).click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Enter a valid email address")).toBeInTheDocument();
    expect(screen.getByText("Enter your password")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
    expect(loginMock).not.toHaveBeenCalled();
  });

  it("signs in and goes to the dashboard by default (email normalised by the schema)", async () => {
    loginMock.mockResolvedValueOnce({ mfaRequired: false, user: USER });
    render(<LoginForm />);
    await fillAndSubmit();

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/dashboard"));
    expect(loginMock).toHaveBeenCalledExactlyOnceWith({
      email: "viewer@hopeclub.org",
      password: "correct horse battery",
    });
  });

  it("honours a relative ?next= after sign-in", async () => {
    loginMock.mockResolvedValueOnce({ mfaRequired: false, user: USER });
    render(<LoginForm next="/donors?q=khan" />);
    await fillAndSubmit();

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/donors?q=khan"));
  });

  it.each(["//evil.example", "https://evil.example/", "/\\evil.example"])(
    "ignores the open-redirect attempt %s",
    async (next) => {
      loginMock.mockResolvedValueOnce({ mfaRequired: false, user: USER });
      render(<LoginForm next={next} />);
      await fillAndSubmit();

      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/dashboard"));
    },
  );

  it("moves to the MFA step with the ticket kept in memory only", async () => {
    loginMock.mockResolvedValueOnce({ mfaRequired: true, ticket: TICKET, enrollmentRequired: true });
    render(<LoginForm next="/payments" />);
    await fillAndSubmit();

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/mfa?next=%2Fpayments"));
    expect(router.replace).not.toHaveBeenCalled();
    expect(getPendingMfa()).toMatchObject({ ticket: TICKET, enrollmentRequired: true });

    // The ticket is credential-like: not in the URL and not in web storage.
    expect(JSON.stringify(router.push.mock.calls)).not.toContain(TICKET);
    expect(JSON.stringify({ ...window.localStorage })).not.toContain(TICKET);
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(TICKET);
  });

  it("shows one generic message for bad credentials or a locked account", async () => {
    loginMock.mockRejectedValueOnce(new ApiError(problem(401, "unauthorized")));
    render(<LoginForm />);
    await fillAndSubmit();

    expect(await screen.findByRole("alert")).toHaveTextContent("The email or password is incorrect.");
    expect(router.replace).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  it("explains rate limiting using Retry-After", async () => {
    loginMock.mockRejectedValueOnce(new ApiError(problem(429, "rate-limited"), 30));
    render(<LoginForm />);
    await fillAndSubmit();

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many sign-in attempts. Please try again in 30 seconds.");
  });

  it("does not echo server error details", async () => {
    loginMock.mockRejectedValueOnce(
      new ApiError({ ...problem(500, "internal"), detail: "stack trace: db password=hunter2" }),
    );
    render(<LoginForm />);
    await fillAndSubmit();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("We couldn't sign you in right now. Please try again.");
    expect(alert).not.toHaveTextContent("hunter2");
  });
});
