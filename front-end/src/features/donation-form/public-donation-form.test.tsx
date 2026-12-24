import userEvent from "@testing-library/user-event";
import { chooseOption } from "@/test/controls";
import { todayIsoDate } from "@/lib/format";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { type FormSubmit, COOKIE_CSRF, CSRF_HEADER, type DonationForm } from "@hope/shared";
import { TEST_LOOKUPS } from "@/test/lookups";
import { PublicDonationForm } from "./public-donation-form";

const token = "valid-test-token-for-donations";
const api = "https://portal.test/bff/donation-form";
const uploadUrl = "https://portal.test/uploads";
const key = "quarantine/proofs/" + crypto.randomUUID() + "/" + crypto.randomUUID();
const lists: DonationForm = {
  projectNames: TEST_LOOKUPS.projectNames,
  projectTypes: TEST_LOOKUPS.projectTypes,
  genders: TEST_LOOKUPS.statuses.gender,
  paymentModes: TEST_LOOKUPS.statuses.payment_mode,
  paymentMethods: TEST_LOOKUPS.paymentMethods,
};
const known = { registered: true, greetingName: "Ahmed K." };
const server = setupServer(
  http.post(api + "/open", () => HttpResponse.json(lists)),
  http.post(api + "/phone", () => HttpResponse.json(known)),
  http.post(api + "/proof-uploads", () => HttpResponse.json({ key, uploadUrl })),
  http.put(uploadUrl, () => new HttpResponse(null, { status: 200 })),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.useRealTimers();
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
const closed = () => fail(404, "donation-form-closed");
const change = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name = "Continue") => fireEvent.click(screen.getByRole("button", { name }));
async function open() {
  render(<PublicDonationForm token={token} />);
  return screen.findByRole("textbox", { name: /Phone number/ });
}
async function donation(registered = true) {
  await open();
  change(/^Phone number/, "03001234567");
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled(), {
    timeout: 2500,
  });
  click();
  if (!registered) {
    change(/^Full name/, "Mina Ali");
    change(/^City/, "Karachi");
    click();
  }
  await screen.findByLabelText(/^Amount/);
  change(/^Amount/, "1350.50");
}
async function payment(registered = true) {
  await donation(registered);
  click();
  await screen.findByLabelText(/^Paid via/);
  await chooseOption(userEvent.setup(), screen.getByLabelText(/^Paid via/), "cash");
}
function attach() {
  const file = new File(["%PDF-1.4"], "slip.pdf", { type: "application/pdf" });
  fireEvent.change(screen.getByLabelText(/^Payment proof/, { selector: "input" }), {
    target: { files: [file] },
  });
}
async function review() {
  change(/^Reference No/, "TRX-009");
  attach();
  await screen.findByText(/Uploaded/);
  click();
  await screen.findByText("Review and send");
}

it("checks only the paused number, ignores the earlier reply and drops the greeting on edit", async () => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: string[] = [];
  server.use(
    http.post(api + "/phone", async ({ request }) => {
      const { phone } = (await request.json()) as { phone: string };
      calls.push(phone);
      if (calls.length === 1) {
        await held;
        return HttpResponse.json({ registered: false, greetingName: null });
      }
      return HttpResponse.json(known);
    }),
  );
  await open();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  change(/^Phone number/, "0300123");
  await advance(400);
  change(/^Phone number/, "03001234567");
  await advance(599);
  expect(calls).toEqual([]);
  await advance(1);
  change(/^Phone number/, "03001234568");
  await advance(601);
  vi.useRealTimers();
  await screen.findByText("Welcome back, Ahmed K.");
  release();
  await act(async () => {
    await held;
  });
  expect(calls).toEqual(["03001234567", "03001234568"]);
  click();
  expect(screen.getByText("Welcome back, Ahmed K.")).toBeVisible();
  expect(screen.queryByLabelText(/^Full name/)).toBeNull();
  click("Back");
  change(/^Phone number/, "030");
  expect(screen.queryByText(/Welcome back/)).toBeNull();
});

it("requires the matching project type, clears it on a new choice and checks installment amounts", async () => {
  await donation();
  await chooseOption(userEvent.setup(), screen.getByLabelText(/^Project/), "water");
  click();
  await screen.findByText("Choose a project type", { selector: "p span" });
  await chooseOption(userEvent.setup(), screen.getByLabelText(/^Project type/), "water_bottles");
  await waitFor(() => expect(screen.getByLabelText(/^Project type/)).not.toHaveAttribute("aria-invalid", "true"));
  await chooseOption(userEvent.setup(), screen.getByLabelText(/^Project\s*Optional$/), "gaza");
  expect(screen.queryByLabelText(/^Project type/)).toBeNull();
  click();
  await screen.findByLabelText(/^Paid via/);
  expect(screen.getByLabelText(/^Amount paid/)).toHaveValue("1350.50");
  expect(screen.getByLabelText(/^Amount paid/)).toHaveAttribute("readonly");
  await chooseOption(userEvent.setup(), screen.getByLabelText(/^Payment mode/), "installment");
  change(/^Amount paid/, "1350.50");
  await chooseOption(userEvent.setup(), screen.getByLabelText(/^Paid via/), "cash");
  change(/^Reference No/, "ref456");
  attach();
  await screen.findByText(/Uploaded/);
  click();
  await screen.findByText(/Enter less than/);
  change(/^Amount paid/, "10.25");
  await waitFor(() => expect(screen.queryByText(/Enter less than/)).toBeNull());
  click();
  await screen.findByText("Review and send");
  expect(screen.queryByText("Water Bottles")).toBeNull();
});

it("requires a proof and reference, retains the file and key on 409 and network failure and sends no staff credentials", async () => {
  const requests: {
    key: string | null;
    body: FormSubmit;
    credentials: string;
    csrf: string | null;
  }[] = [];
  document.cookie = COOKIE_CSRF + "=staff; Secure; Path=/";
  server.use(
    http.post(api + "/submissions", async ({ request }) => {
      requests.push({
        key: request.headers.get("idempotency-key"),
        body: (await request.json()) as FormSubmit,
        credentials: request.credentials,
        csrf: request.headers.get(CSRF_HEADER),
      });
      if (requests.length === 1)
        return fail(409, "reference-already-used", "This reference is already recorded.");
      if (requests.length === 2) return fail(502, "bad-gateway");
      return HttpResponse.json({ received: true });
    }),
  );
  await donation();
  click();
  const method = await screen.findByLabelText(/^Paid via/);
  click();
  await screen.findByText("Add your payment proof.");
  expect(method).toHaveAttribute("aria-invalid", "true");
  await chooseOption(userEvent.setup(), method, "cash");
  await waitFor(() => expect(method).not.toHaveAttribute("aria-invalid", "true"));
  expect(screen.getByText(/Enter the reference number/)).toBeVisible();
  await review();
  click("Send donation");
  await screen.findByText("This reference is already recorded.");
  expect(screen.getByText("slip.pdf")).toBeVisible();
  change(/^Reference No/, "TRX-010");
  click();
  await screen.findByText("Review and send");
  click("Send donation");
  await screen.findByText(/couldn’t confirm|couldn't confirm/);
  expect(screen.queryByText(/Internal diagnostic/)).toBeNull();
  click("Send donation");
  await screen.findByText(/Thank you/);
  expect(screen.getByRole("link")).toHaveAttribute("href", "/login?as=donor");
  expect(requests).toHaveLength(3);
  expect(requests[0]?.key).toBeTruthy();
  expect(new Set(requests.map((r) => r.key)).size).toBe(1);
  expect(requests[1]).toEqual(requests[2]);
  expect(requests[2]).toMatchObject({
    csrf: null,
    credentials: "omit",
    body: {
      token,
      amount: "1350.50",
      proofKey: key,
      paymentMode: "full",
      payment: { method: "cash", amount: "1350.50", paymentDate: todayIsoDate(), transactionRef: "TRX-010" },
    },
  });
  expect(requests[2]?.body).not.toHaveProperty("donor");
  click("Send another donation");
  expect(await screen.findByLabelText(/^Phone number/)).toHaveValue("");
});

it("returns a new donor to the refused field with their draft, then explains an already used key", async () => {
  let count = 0;
  server.use(
    http.post(api + "/phone", () => HttpResponse.json({ registered: false, greetingName: null })),
    http.post(api + "/submissions", () =>
      ++count === 1
        ? fail(422, "validation-failed", "Check your name", "donor.fullName")
        : fail(409, "idempotency-key-reused"),
    ),
  );
  await payment(false);
  await review();
  click("Send donation");
  await screen.findByText("Check your name");
  expect(screen.getByLabelText(/^City/)).toHaveValue("Karachi");
  change(/^Full name/, "Mina Khan");
  click();
  await screen.findByDisplayValue("1350.50");
  click();
  await screen.findByDisplayValue("TRX-009");
  click();
  await screen.findByText("Review and send");
  click("Send donation");
  await screen.findByText(/already received the first version/);
});

it("respects Retry-After without losing the phone, and greets without a name", async () => {
  let calls = 0;
  server.use(
    http.post(api + "/phone", () =>
      ++calls === 1
        ? fail(429, "rate-limited")
        : HttpResponse.json({ ...known, greetingName: null }),
    ),
  );
  await open();
  change(/^Phone number/, "03001234567");
  await screen.findByText(/Too many tries/);
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  expect(screen.getByLabelText(/^Phone number/)).toHaveValue("03001234567");
  await screen.findByText("Welcome back!", {}, { timeout: 3000 });
  expect(calls).toBe(2);
});

it("holds a send until Retry-After expires and gives the next donation a fresh key", async () => {
  const keys: (string | null)[] = [];
  server.use(
    http.post(api + "/submissions", ({ request }) => {
      keys.push(request.headers.get("idempotency-key"));
      return keys.length === 1 ? fail(429, "rate-limited") : HttpResponse.json({ received: true });
    }),
  );
  await payment();
  await review();
  click("Send donation");
  await screen.findByText(/Too many tries/);
  expect(screen.getByRole("button", { name: "Send donation" })).toBeDisabled();
  expect(screen.getByText("TRX-009")).toBeVisible();
  await waitFor(() => expect(screen.getByRole("button", { name: "Send donation" })).toBeEnabled(), {
    timeout: 2500,
  });
  click("Send donation");
  await screen.findByText(/Thank you/);
  click("Send another donation");
  await screen.findByLabelText(/^Phone number/);
  change(/^Phone number/, "03001234567");
  await screen.findByText("Welcome back, Ahmed K.", {}, { timeout: 2500 });
  click();
  change(/^Amount/, "725");
  click();
  await screen.findByLabelText(/^Paid via/);
  await chooseOption(userEvent.setup(), screen.getByLabelText(/^Paid via/), "cash");
  await review();
  click("Send donation");
  await screen.findByText(/Thank you/);
  expect(keys).toHaveLength(3);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).toBeTruthy();
  expect(keys[2]).not.toBe(keys[0]);
});

it.each([
  [422, "validation-failed", "This PDF is protected. Send a screenshot instead."],
  [
    503,
    "virus-scan-unavailable",
    "Try again in a few minutes, or send a photo or screenshot instead.",
  ],
] as const)(
  "returns a refused proof (%i) to Payment and keeps the reference during replacement",
  async (status, slug, message) => {
    const signed = vi.fn();
    const attempts: FormSubmit[] = [];
    server.use(
      http.post(api + "/proof-uploads", () => {
        signed();
        return HttpResponse.json({ key, uploadUrl });
      }),
      http.post(api + "/submissions", async ({ request }) => {
        attempts.push((await request.json()) as FormSubmit);
        if (attempts.length > 1) return HttpResponse.json({ received: true });
        return HttpResponse.json(
          {
            status,
            type: slug,
            title: "Could not check file",
            errors: [{ path: "proofKey", message }],
          },
          { status },
        );
      }),
    );
    await payment();
    await review();
    click("Send donation");
    await screen.findByText(message);
    const picker = screen.getByLabelText(/^Payment proof/, { selector: "input" });
    expect(picker).toHaveAccessibleDescription(message);
    if (status === 422) {
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      expect(screen.queryByText(/Uploaded/)).toBeNull();
      const replacement = new File(["replacement"], "new-slip.pdf", { type: "application/pdf" });
      fireEvent.change(picker, { target: { files: [replacement] } });
      await screen.findByText(/Uploaded/);
    }
    expect(screen.getByLabelText(/^Reference No/)).toHaveValue("TRX-009");
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    click();
    await screen.findByText("Review and send");
    click("Send donation");
    await screen.findByText(/Thank you/);
    expect(signed).toHaveBeenCalledTimes(status === 422 ? 2 : 1);
    if (status === 503) expect(attempts[1]).toEqual(attempts[0]);
  },
);

it.each(["open", "phone", "proof-uploads", "submissions"])(
  "replaces a closed form during %s",
  async (path) => {
    server.use(http.post(api + "/" + path, closed));
    if (path === "open") render(<PublicDonationForm token={token} />);
    else if (path === "phone") {
      await open();
      change(/^Phone number/, "03001234567");
    } else {
      await payment();
      if (path === "proof-uploads") attach();
      else {
        await review();
        click("Send donation");
      }
    }
    await screen.findByText(/This link is no longer active/);
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  },
);
