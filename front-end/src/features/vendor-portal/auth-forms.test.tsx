import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { VendorLoginForm, VendorSetupForm } from "./auth-forms";

const base = "https://portal.test/bff/vendor-portal/auth";
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

it("checks only on submit, normalises the ID and asks for a new code on refusal", async () => {
  const check = vi.fn();
  server.use(http.post(base + "/setup/check", async ({ request }) => {
    check(await request.json());
    return HttpResponse.json({ title: "Invalid code" }, { status: 422 });
  }));
  const user = userEvent.setup();
  render(<VendorSetupForm />);
  await user.type(screen.getByLabelText(/Vendor ID/), "vn 12");
  await user.type(screen.getByLabelText(/Setup code/), "ABCD-EFGH");
  await user.tab();
  expect(check).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByText(/ask HOPE Club for a new code/);
  await user.clear(screen.getByLabelText(/Setup code/));
  await user.tab();
  expect(check).toHaveBeenCalledExactlyOnceWith({ vendorCode: "VN-000012", code: "ABCDEFGH" });
});

it.each(["unknown", "locked", "wrong password"])("uses one sign-in refusal even for %s", async reason => {
  server.use(http.post(base + "/login", () => HttpResponse.json({ title: reason }, { status: 401 })));
  const user = userEvent.setup();
  render(<VendorLoginForm />);
  await user.type(screen.getByLabelText(/Vendor ID/), "VN12");
  await user.type(screen.getByLabelText(/^Password/), "bad");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t sign you in. Check your Vendor ID and password.");
});
