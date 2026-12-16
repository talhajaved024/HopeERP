import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { clearPendingMfa, getPendingMfa } from "../mfa-ticket";
import { AcceptInviteForm } from "./accept-invite-form";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const token = "invite-test-token-12345678";
const password = "Orchid!Velvet82Copper";
const base = "https://portal.test/bff/auth/invite";
const valid = () =>
  HttpResponse.json({
    email: "sara@example.org",
    fullName: "Sara Ahmed",
    roleLabel: "Finance",
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
  });
const problem = (path: string, status = 422) =>
  HttpResponse.json(
    { type: "validation", title: "Invalid", status, errors: [{ path, message: "Found in a data breach" }] },
    { status },
  );
const server = setupServer(http.post(base + "/check", valid));
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearPendingMfa();
  vi.clearAllMocks();
});
afterAll(() => server.close());

async function submit(repeat = password) {
  const user = userEvent.setup({ delay: null });
  await user.type(await screen.findByLabelText("Password"), password);
  await user.type(screen.getByLabelText("Repeat password"), repeat);
  await user.click(screen.getByRole("button", { name: "Set password and continue" }));
}

it("checks the invitation, sends only the password and token and hands off the enrollment ticket", async () => {
  const sent = vi.fn();
  server.use(
    http.post(base + "/check", async ({ request }) => {
      sent(await request.json());
      return valid();
    }),
    http.post(base + "/accept", async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json({ mfaRequired: true, ticket: "test-ticket", enrollmentRequired: true });
    }),
  );
  render(<AcceptInviteForm token={token} />);
  expect(screen.getByRole("status")).toHaveTextContent("Checking");
  expect(await screen.findByRole("heading", { name: "Welcome, Sara Ahmed" })).toBeVisible();
  expect(screen.getByText("Choose a password for sara@example.org (Finance).")).toBeVisible();
  expect(screen.getByText(/This link expires at/)).toBeVisible();
  await submit();
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/mfa"));
  expect(sent.mock.calls).toEqual([[{ token }], [{ token, password }]]);
  expect(getPendingMfa()).toMatchObject({ ticket: "test-ticket", enrollmentRequired: true });
});

it("requires matching passwords before continuing without MFA", async () => {
  const accept = vi.fn(() => HttpResponse.json({ mfaRequired: false }));
  server.use(http.post(base + "/accept", accept));
  render(<AcceptInviteForm token={token} />);
  await submit("different");
  expect(await screen.findByText(/passwords don't match/)).toBeVisible();
  expect(accept).not.toHaveBeenCalled();
  const user = userEvent.setup({ delay: null });
  await user.clear(screen.getByLabelText("Repeat password"));
  await user.type(screen.getByLabelText("Repeat password"), password);
  await user.click(screen.getByRole("button", { name: /Set password/ }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/dashboard"));
});

it.each(["check", "accept"])("shows an expired or used invitation during %s", async (step) => {
  server.use(http.post(base + "/" + step, () => problem("token")));
  render(<AcceptInviteForm token={token} />);
  if (step === "accept") await submit();
  expect(await screen.findByRole("heading", { name: "This invitation link has expired" })).toBeVisible();
  expect(screen.getByRole("link")).toHaveAttribute("href", "/login");
  expect(screen.queryByLabelText("Password")).toBeNull();
});

it("shows a breached password error on the password field", async () => {
  server.use(http.post(base + "/accept", () => problem("password")));
  render(<AcceptInviteForm token={token} />);
  await submit();
  expect(await screen.findByText("Found in a data breach")).toBeVisible();
  expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
});

it.each(["check", "accept"])("explains a rate limit during %s", async (step) => {
  server.use(http.post(base + "/" + step, () => problem("", 429)));
  render(<AcceptInviteForm token={token} />);
  if (step === "accept") await submit();
  expect(await screen.findByText(/Too many attempts/)).toBeVisible();
});
