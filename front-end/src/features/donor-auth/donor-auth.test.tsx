import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Problem } from "@hope/shared";
import type * as DonorAuthApi from "@/features/donor-auth/api";
import { buildCsp } from "@/lib/csp";
import { isDonorAuthPath } from "@/lib/donor-routes";
import { ApiError } from "@/lib/problem";
import { percentOf } from "@/features/donor-portal/components/donor-parts";
import { validateMediaFile } from "@/features/donations/media";

// ---------- Mocks ------------------------------------------------------

let search = "";
const listeners = new Set<() => void>();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/login",
  useSearchParams: () => new URLSearchParams(search),
}));

const api = {
  donorLogin: vi.fn<(body: { identifier: string; password: string }) => Promise<unknown>>(),
  donorResendVerification: vi.fn<(email: string) => Promise<void>>(),
};
vi.mock("@/features/donor-auth/api", async (original) => ({
  ...(await original<typeof DonorAuthApi>()),
  donorLogin: (body: { identifier: string; password: string }) => api.donorLogin(body),
  donorResendVerification: (email: string) => api.donorResendVerification(email),
}));
vi.mock("@/features/auth/api", () => ({ login: vi.fn() }));

const { LoginSwitcher } = await import("@/features/donor-auth/components/login-switcher");
const { DonorLoginForm } = await import("@/features/donor-auth/components/donor-login-form");

const problem = (status: number, slug: string): Problem => ({ type: `https://api.hopeclub.org/problems/${slug}`, title: "x", status });

beforeEach(() => {
  search = "";
  listeners.clear();
  api.donorLogin.mockReset();
  api.donorResendVerification.mockReset();
  window.history.replaceState(null, "", "/login");
});

// ---------- The Staff / Donor switch -----------------------------------

describe("LoginSwitcher", () => {
  const face = (name: string) => screen.getByRole("form", { name, hidden: true }).closest("[data-face]");

  it("shows the staff form first, with the donor form present but out of reach", () => {
    render(<LoginSwitcher next={null} twoStep={false} googleEnabled={false} />);

    expect(screen.getByRole("tab", { name: "Staff" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Donor" })).toHaveAttribute("aria-selected", "false");
    expect(face("Sign in")).toHaveAttribute("data-face", "active");
    // The side facing away cannot be focused, clicked or read.
    expect(face("Donor sign in")).toHaveAttribute("data-face", "hidden");
    expect(face("Donor sign in")).toHaveAttribute("inert");
    expect(face("Donor sign in")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("puts ?as=donor in the address when Donor is chosen, without loading a page", async () => {
    const replace = vi.spyOn(window.history, "replaceState");
    render(<LoginSwitcher next={null} twoStep={false} googleEnabled={false} />);
    await userEvent.setup({ delay: null }).click(screen.getByRole("tab", { name: "Donor" }));

    expect(replace).toHaveBeenLastCalledWith(null, "", "/login?as=donor");
    replace.mockRestore();
  });

  it("opens on the donor side for ?as=donor, and offers Google only when it is switched on", () => {
    search = "as=donor";
    const { unmount } = render(<LoginSwitcher next={null} twoStep={false} googleEnabled />);
    expect(screen.getByRole("tab", { name: "Donor" })).toHaveAttribute("aria-selected", "true");
    expect(face("Donor sign in")).toHaveAttribute("data-face", "active");
    expect(face("Sign in")).toHaveAttribute("inert");
    expect(screen.getByRole("link", { name: "Continue with Google" })).toHaveAttribute("href", "/bff/donor-portal/auth/google/start");
    expect(screen.getByRole("link", { name: "Create a donor account" })).toHaveAttribute("href", "/donor/register");
    unmount();

    render(<LoginSwitcher next={null} twoStep={false} googleEnabled={false} />);
    expect(screen.queryByRole("link", { name: "Continue with Google" })).not.toBeInTheDocument();
  });

  it("explains a failed Google sign-in on the donor side", () => {
    search = "as=donor&error=google";
    render(<LoginSwitcher next={null} twoStep={false} googleEnabled />);
    expect(screen.getByRole("alert")).toHaveTextContent("couldn't sign you in with Google");
  });
});

// ---------- Donor sign-in ----------------------------------------------

describe("DonorLoginForm", () => {
  async function submit(email = "amina@example.org", password = "correct horse battery staple") {
    const user = userEvent.setup({ delay: null });
    await user.type(screen.getByLabelText("Email or Donor ID"), email);
    await user.type(screen.getByLabelText("Password"), password);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    return user;
  }

  it("submits a Donor ID in the identifier field", async () => {
    api.donorLogin.mockRejectedValue(new ApiError(problem(401, "unauthorized")));
    render(<DonorLoginForm googleEnabled={false} />);
    await submit("dn-123");
    expect(api.donorLogin).toHaveBeenCalledWith(expect.objectContaining({ identifier: "dn-123" }));
  });

  it("gives one message for every refused sign-in", async () => {
    api.donorLogin.mockRejectedValue(new ApiError(problem(401, "unauthorized")));
    render(<DonorLoginForm googleEnabled={false} />);
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email, Donor ID or password");
  });

  it("never offers an email resend to a Donor ID", async () => {
    api.donorLogin.mockRejectedValue(new ApiError(problem(403, "email-not-verified")));
    render(<DonorLoginForm googleEnabled={false} />);
    await submit("DN-000123");
    expect(screen.queryByText("Send the link again")).toBeNull();
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email, Donor ID or password");
  });

  it("offers to send the confirmation link again when the address is not confirmed yet", async () => {
    api.donorLogin.mockRejectedValue(new ApiError(problem(403, "email-not-verified")));
    api.donorResendVerification.mockResolvedValue();
    render(<DonorLoginForm googleEnabled={false} />);
    const user = await submit();

    expect(await screen.findByText("Confirm your email address first")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send the link again" }));
    await waitFor(() => expect(api.donorResendVerification).toHaveBeenCalledWith("amina@example.org"));
    expect(await screen.findByText("We sent the link again.")).toBeInTheDocument();
  });

  it("says when sign-in is being rate limited", async () => {
    api.donorLogin.mockRejectedValue(new ApiError(problem(429, "rate-limited"), 30));
    render(<DonorLoginForm googleEnabled={false} />);
    await act(async () => void (await submit()));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many sign-in attempts. Please try again in 30 seconds.");
  });
});

// ---------- Small rules ------------------------------------------------

describe("donor portal rules", () => {
  it("knows which sign-in addresses are the donor side", () => {
    expect(isDonorAuthPath("/login", "donor")).toBe(true);
    expect(isDonorAuthPath("/login", null)).toBe(false);
    expect(isDonorAuthPath("/login", "staff")).toBe(false);
    expect(isDonorAuthPath("/donor/register", null)).toBe(true);
    expect(isDonorAuthPath("/reset-password", "donor")).toBe(false);
  });

  it("computes a share for progress bars and never leaves 0–100", () => {
    expect(percentOf("25000.00", "100000.00")).toBe(25);
    expect(percentOf("0.00", "100.00")).toBe(0);
    expect(percentOf("150.00", "100.00")).toBe(100);
    expect(percentOf("10.00", "0.00")).toBe(0);
  });

  it("checks a photo or video before uploading it", () => {
    const file = (name: string, type: string, size: number) => {
      const f = new File(["x"], name, { type });
      Object.defineProperty(f, "size", { value: size });
      return f;
    };
    expect(validateMediaFile(file("well.jpg", "image/jpeg", 2_000_000))).toBeNull();
    expect(validateMediaFile(file("well.mp4", "video/mp4", 100 * 1024 * 1024))).toBeNull();
    expect(validateMediaFile(file("well.mp4", "video/mp4", 100 * 1024 * 1024 + 1))).toContain("at most 100 MB");
    expect(validateMediaFile(file("clip.mov", "video/quicktime", 1000))).toContain("MP4 or WebM");
    expect(validateMediaFile(file("notes.pdf", "application/pdf", 1000))).toContain("JPEG, PNG or WebP");
  });

  it("lets videos play from storage, and from nowhere else", () => {
    const csp = buildCsp({ nonce: "n", isDev: false, storageHost: "https://files.example.org" });
    expect(csp).toContain("media-src 'self' blob: https://files.example.org");
    expect(buildCsp({ nonce: "n", isDev: false })).toContain("media-src 'self' blob:;");
  });
});
