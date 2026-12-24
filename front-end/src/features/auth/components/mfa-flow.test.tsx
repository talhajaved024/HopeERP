import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { renderWithQuery } from "@/test/render";
import { clearPendingMfa, getPendingMfa, setPendingMfa } from "../mfa-ticket";
import { MfaFlow } from "./mfa-flow";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
const api = "https://portal.test/bff/auth/mfa";
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearPendingMfa();
  vi.clearAllMocks();
});
afterAll(() => server.close());

const ticket = "first-test-ticket-0123456789";
const enrollmentTicket = "replacement-ticket-0123456789";
const qrCode = "data:image/svg+xml;base64,PHN2Zy8+";
const first = () => screen.getByLabelText("Digit 1 of 6");
const verify = () => screen.getByRole("button", { name: "Verify" });
function show(enrolling = false, next?: string) {
  setPendingMfa(ticket, enrolling);
  renderWithQuery(<MfaFlow next={next} />);
  return userEvent.setup({ delay: null });
}
function respond(status = 200, wait = 0) {
  const posted = vi.fn();
  server.use(
    http.post(api, async ({ request }) => {
      posted(await request.json());
      return status === 200
        ? HttpResponse.json({ recoveryCodes: [] })
        : HttpResponse.json(
            { type: "error", status, title: "Refused" },
            { status, headers: wait ? { "retry-after": String(wait) } : {} },
          );
    }),
  );
  return posted;
}

it("shows the server QR in setup, discloses the key and uses the replacement ticket before showing recovery codes", async () => {
  const posted = vi.fn();
  const enroll = vi.fn(() =>
    HttpResponse.json({ ticket: enrollmentTicket, secret: "TESTKEY1", otpauthUrl: "otpauth://totp/test", qrCode }),
  );
  server.use(
    http.post(api + "/enroll", enroll),
    http.post(api, async ({ request }) => {
      posted(await request.json());
      return HttpResponse.json({ recoveryCodes: ["abcde-12345"] });
    }),
  );
  const user = show(true);
  expect(screen.getByRole("status", { name: "Preparing QR code" })).toBeVisible();
  expect(first()).toBeDisabled();
  const qr = await screen.findByRole("img", { name: "QR code to add HOPE Club ERP to your authenticator app" });
  expect(qr).toHaveAttribute("src", qrCode);
  expect(qr).toHaveAttribute("width", "184");
  expect(qr.parentElement).toHaveClass("bg-white");
  expect(screen.queryByText("Use a recovery code instead")).toBeNull();
  expect(screen.queryByTestId("mfa-secret")).not.toBeInTheDocument();
  await user.click(screen.getByText("Can't scan it? Enter a setup key instead"));
  expect(screen.getByTestId("mfa-secret")).toHaveTextContent("TEST KEY1");
  expect(screen.getByRole("button", { name: "Copy setup key" })).toBeVisible();
  expect(screen.getByRole("link", { name: /On this device/ })).toHaveAttribute("href", "otpauth://totp/test");
  await user.click(first());
  await user.keyboard("123456");
  expect(await screen.findByText("Save your recovery codes")).toBeVisible();
  expect(posted).toHaveBeenCalledExactlyOnceWith({ ticket: enrollmentTicket, code: "123456" });
  expect(enroll).toHaveBeenCalledOnce();
  expect(replace).not.toHaveBeenCalled();
  expect(screen.queryByRole("img")).toBeNull();
  const done = screen.getByRole("button", { name: "Continue to the portal" });
  expect(done).toBeDisabled();
  await user.click(screen.getByRole("checkbox"));
  await user.click(done);
  expect(replace).toHaveBeenCalledWith("/dashboard");
});

it("auto-submits only once and resumes the requested page", async () => {
  const posted = respond();
  const user = show(false, "/receipts");
  expect(verify()).toBeDisabled();
  expect(screen.queryByRole("img")).toBeNull();
  await user.keyboard("00123");
  expect(posted).not.toHaveBeenCalled();
  await user.keyboard("4");
  fireEvent.submit(screen.getByRole("form"));
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/receipts"));
  expect(posted).toHaveBeenCalledExactlyOnceWith({ ticket, code: "001234" });
  expect(getPendingMfa()).toBeNull();
});

it("disables every box during the check", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  server.use(
    http.post(api, async () => {
      await pending;
      return HttpResponse.json({ recoveryCodes: [] });
    }),
  );
  show();
  fireEvent.input(first(), { target: { value: "654321" } });
  expect(await screen.findByText("Checking…")).toBeVisible();
  for (const box of screen.getAllByRole("textbox")) expect(box).toBeDisabled();
  expect(verify()).toBeDisabled();
  finish();
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
});

it("clears and refocuses after rejection without replaying the failed attempt", async () => {
  const posted = respond(401);
  const user = show();
  await user.paste("123 456");
  expect(await screen.findByRole("alert")).toHaveTextContent("That code didn't work");
  expect(first()).toHaveFocus();
  for (const box of screen.getAllByRole("textbox")) expect(box).toHaveValue("");
  expect(verify()).toBeDisabled();
  await user.keyboard("65432");
  expect(posted).toHaveBeenCalledOnce();
  await user.keyboard("1");
  await waitFor(() => expect(posted).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole("alert")).toBeVisible();
});

it("honors Retry-After before allowing another attempt", async () => {
  const posted = respond(429, 1);
  const user = show();
  await user.keyboard("123456");
  expect(await screen.findByRole("alert")).toHaveTextContent("Please try again in 1 second.");
  expect(first()).toBeDisabled();
  expect(verify()).toBeDisabled();
  await user.keyboard("123456");
  await waitFor(() => expect(first()).toHaveFocus(), { timeout: 2500 });
  expect(first()).toBeEnabled();
  expect(posted).toHaveBeenCalledOnce();
});

it("switches modes without carrying digits over and submits recovery codes manually", async () => {
  const posted = respond();
  const user = show();
  await user.keyboard("123");
  await user.click(screen.getByRole("button", { name: "Use a recovery code instead" }));
  expect(screen.getByLabelText("Recovery code")).toHaveValue("");
  await user.click(screen.getByRole("button", { name: "Use the authenticator app" }));
  expect(first()).toHaveFocus();
  expect(first()).toHaveValue("");
  await user.click(screen.getByRole("button", { name: "Use a recovery code instead" }));
  await user.type(screen.getByLabelText("Recovery code"), "abcde-12345");
  expect(posted).not.toHaveBeenCalled();
  await user.click(verify());
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
  expect(posted).toHaveBeenCalledExactlyOnceWith({ ticket, code: "abcde-12345" });
});
