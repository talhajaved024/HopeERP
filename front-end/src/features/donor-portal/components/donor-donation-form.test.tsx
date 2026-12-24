import userEvent from "@testing-library/user-event";
import { chooseOption } from "@/test/controls";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  COOKIE_CSRF,
  COOKIE_DONOR_CSRF,
  CSRF_HEADER,
  IDEMPOTENCY_HEADER,
  type DonationForm,
} from "@hope/shared";
import { TEST_LOOKUPS } from "@/test/lookups";
import { DonorDonationForm } from "./donor-donation-form";
import { DonorSubmissions } from "./donor-submissions";
import { RefreshDonorHome, DonorReadError } from "./donor-refresh";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const api = "https://portal.test/bff/donor-portal";
const presign = api + "/donation-form/proof-uploads";
const submissions = api + "/submissions";
const uploadUrl = "https://portal.test/uploads";
const key = "quarantine/proofs/" + crypto.randomUUID() + "/" + crypto.randomUUID();
const lists: DonationForm = {
  projectNames: TEST_LOOKUPS.projectNames,
  projectTypes: TEST_LOOKUPS.projectTypes,
  genders: TEST_LOOKUPS.statuses.gender,
  paymentModes: TEST_LOOKUPS.statuses.payment_mode,
  paymentMethods: TEST_LOOKUPS.paymentMethods,
};
const server = setupServer(
  http.post(presign, () => HttpResponse.json({ key, uploadUrl }, { status: 201 })),
  http.put(uploadUrl, () => new HttpResponse(null, { status: 200 })),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
  for (const cookie of [COOKIE_DONOR_CSRF, COOKIE_CSRF])
    document.cookie = cookie + "=; Max-Age=0; Secure; Path=/";
});
afterAll(() => server.close());

const fail = (status: number, type: string, detail = "Internal diagnostic", path?: string) =>
  HttpResponse.json(
    {
      status,
      type,
      title: "Request failed",
      detail,
      errors: path ? [{ path, message: detail }] : undefined,
    },
    { status, headers: { "Retry-After": "1" } },
  );
const click = (name = "Continue") => fireEvent.click(screen.getByRole("button", { name }));
const change = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function payment() {
  render(<DonorDonationForm lists={lists} />);
  expect(screen.queryByLabelText(/Phone|Full name/)).toBeNull();
  change(/^Amount/, "1350.50");
  change(/^Purpose/, "School");
  click();
  await screen.findByLabelText(/^Paid via/);
  await chooseOption(userEvent.setup(), screen.getByLabelText(/^Paid via/), "cash");
}
async function attach(name = "slip.pdf") {
  const file = new File(["%PDF-1.4"], name, { type: "application/pdf" });
  fireEvent.change(screen.getByLabelText(/^Payment proof/, { selector: "input" }), {
    target: { files: [file] },
  });
  await screen.findByText(/Uploaded/);
}
async function send() {
  click();
  await screen.findByText("Review and send");
  click("Send donation");
}
async function submit() {
  await payment();
  change(/^Reference No/, "TX-123");
  await attach();
  await send();
}

it("uses donor credentials for presign, refresh and submit and keeps one key through a duplicate, renewal and retry", async () => {
  document.cookie = COOKIE_CSRF + "=staff; Secure; Path=/";
  document.cookie = COOKIE_DONOR_CSRF + "=donor; Secure; Path=/";
  const credentials: string[] = [];
  const keys: (string | null)[] = [];
  const bodies: unknown[] = [];
  function record(request: Request) {
    credentials.push(request.credentials + "/" + request.headers.get(CSRF_HEADER));
  }
  server.use(
    http.post(presign, ({ request }) => {
      record(request);
      return HttpResponse.json({ key, uploadUrl });
    }),
    http.post(api + "/auth/refresh", ({ request }) => {
      record(request);
      document.cookie = COOKIE_DONOR_CSRF + "=renewed; Secure; Path=/";
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(submissions, async ({ request }) => {
      record(request);
      keys.push(request.headers.get(IDEMPOTENCY_HEADER));
      bodies.push(await request.json());
      if (keys.length === 1) return fail(409, "reference-already-used", "That number is used.");
      if (keys.length === 2) return fail(401, "unauthorized");
      if (keys.length === 3) return fail(502, "bad-gateway");
      return HttpResponse.json({ received: true });
    }),
  );
  await payment();
  click();
  await screen.findByText("Add your payment proof.");
  expect(screen.getByText(/Enter the reference number/)).toBeVisible();
  change(/^Reference No/, "TX-123");
  await attach();
  await send();
  await screen.findByText("That number is used.");
  expect(screen.getByLabelText(/^Reference No/)).toHaveFocus();
  change(/^Reference No/, "TX-456");
  await send();
  await screen.findByText(/couldn't confirm/);
  expect(screen.queryByText(/Internal diagnostic/)).toBeNull();
  click("Send donation");
  await screen.findByText(/Thank you/);
  expect(screen.getByRole("link")).toHaveAttribute("href", "/my");
  expect(credentials).toEqual([
    ...Array(4).fill("same-origin/donor"),
    "same-origin/renewed",
    "same-origin/renewed",
  ]);
  expect(keys[0]).toBeTruthy();
  expect(new Set(keys).size).toBe(1);
  expect(bodies[1]).toMatchObject({
    amount: "1350.50",
    purpose: "School",
    payment: { transactionRef: "TX-456" },
    proofKey: key,
  });
  expect(bodies[1]).toEqual(bodies[2]);
  expect(bodies[2]).toEqual(bodies[3]);
  for (const field of ["donor", "phone", "token"]) expect(bodies[1]).not.toHaveProperty(field);
});

it("places a 503 scan outage beside the upload and can resend without another upload", async () => {
  const put = vi.fn();
  const bodies: unknown[] = [];
  server.use(
    http.put(uploadUrl, () => {
      put();
      return new HttpResponse(null, { status: 200 });
    }),
    http.post(submissions, async ({ request }) => {
      bodies.push(await request.json());
      return bodies.length === 1
        ? fail(503, "virus-scan-unavailable", "Try scanning again.", "body.proofKey")
        : HttpResponse.json({ received: true }, { status: 201 });
    }),
  );
  await submit();
  await screen.findByText("Try scanning again.");
  expect(screen.getByRole("button", { name: "Replace" })).toHaveAccessibleDescription(
    /Try scanning again/,
  );
  expect(screen.getByLabelText(/^Reference No/)).toHaveValue("TX-123");
  await send();
  await screen.findByText(/Thank you/);
  expect(put).toHaveBeenCalledTimes(1);
  expect(bodies[0]).toEqual(bodies[1]);
});

it("requires a replacement after a refused PDF and keeps the other fields through a 422 and a replay", async () => {
  let calls = 0;
  server.use(
    http.post(submissions, () => {
      if (++calls === 1) return fail(422, "validation-failed", "Protected file.", "proofKey");
      if (calls === 2) return fail(422, "validation-failed", "Check purpose.", "purpose");
      return fail(409, "idempotency-key-reused");
    }),
  );
  await submit();
  await screen.findByText("Protected file.");
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  expect(screen.getByLabelText(/^Reference No/)).toHaveValue("TX-123");
  await attach("other.pdf");
  await send();
  await screen.findByText("Check purpose.");
  expect(screen.getByLabelText(/^Purpose/)).toHaveValue("School");
  change(/^Purpose/, "Water");
  click();
  await screen.findByText("other.pdf");
  await send();
  await screen.findByText(/already received the first version/);
});

it("waits out Retry-After without changing the review", async () => {
  server.use(http.post(submissions, () => fail(429, "rate-limited")));
  await submit();
  await screen.findByText(/Too many tries/);
  const button = screen.getByRole("button", { name: "Send donation" });
  expect(button).toBeDisabled();
  await waitFor(() => expect(button).toBeEnabled(), { timeout: 2500 });
  expect(screen.getByText("TX-123")).toBeVisible();
});

it("omits empty submissions and renders only the donor-safe summary in API order", () => {
  const { container, rerender } = render(<DonorSubmissions submissions={[]} />);
  expect(container).toBeEmptyDOMElement();
  const row = {
    createdAt: "2026-12-22",
    amount: "400.00",
    currency: "PKR",
    paymentDate: "2026-12-20",
    projectNameLabel: "Water",
    projectTypeLabel: "Well",
    staffNote: "Confidential",
  };
  rerender(
    <DonorSubmissions
      submissions={[
        { ...row, id: "1", referenceNo: "NEW", status: "pending" },
        { ...row, id: "2", referenceNo: "OLD", status: "rejected" },
      ]}
    />,
  );
  const items = screen.getAllByRole("listitem");
  expect(items[0]).toHaveTextContent("Waiting for confirmation");
  expect(items[0]).toHaveTextContent("Water · Well");
  expect(items[0]).toHaveTextContent("NEW");
  expect(items[1]).toHaveTextContent("Not accepted");
  expect(items[1]).toHaveTextContent(
    "We could not confirm this payment. Please contact our representative.",
  );
  expect(container).not.toHaveTextContent("Confidential");
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("refreshes home on focus and retries a failed read, then removes the listener", () => {
  const { unmount } = render(
    <>
      <RefreshDonorHome />
      <DonorReadError what="your submissions" retryAfter={null} />
    </>,
  );
  fireEvent.focus(window);
  expect(router.refresh).toHaveBeenCalledTimes(1);
  click("Retry");
  unmount();
  fireEvent.focus(window);
  expect(router.refresh).toHaveBeenCalledTimes(2);
});
