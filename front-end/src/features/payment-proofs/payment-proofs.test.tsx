import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  PROOF_MAX_BYTES,
  PROOFS_PER_DONATION,
  type Donation,
  type MeResponse,
  type Permission,
} from "@hope/shared";
import { SessionProvider } from "@/components/shell/session-context";
import { NewDonationSheet } from "@/features/donations/components/new-donation-sheet";
import { renderWithQuery } from "@/test/render";
import { PaymentProofsCard } from "./payment-proofs-card";
import { DonationAmount } from "./proof-trigger";
import { ProofFile } from "./proof-viewer";

it("keeps the new-tab hint past 30 seconds without framing an unsupported PDF", () => {
  vi.useFakeTimers();
  const original = Object.getOwnPropertyDescriptor(navigator, "pdfViewerEnabled");
  Object.defineProperty(navigator, "pdfViewerEnabled", { configurable: true, value: false });
  try {
    const { container } = render(<ProofFile kind="pdf" path="/proof/file" />);
    expect(container.querySelector("iframe")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(31_000);
    });
    expect(
      screen.getByText("This device can't show a PDF here. Open it in a new tab."),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Open in a new tab" })).toHaveAttribute(
      "href",
      "/bff/proof/file",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  } finally {
    if (original) Object.defineProperty(navigator, "pdfViewerEnabled", original);
    else Reflect.deleteProperty(navigator, "pdfViewerEnabled");
    vi.useRealTimers();
  }
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock(import("@/features/projects/image-upload"), async (original) => ({
  ...(await original()),
  prepareImage: vi.fn(async () => new Blob(["prepared"], { type: "image/jpeg" })),
}));

const api = "https://portal.test/bff";
const list = api + "/donations/gift/proofs";
const presign = api + "/donation-proof-uploads";
const uploadUrl = "https://portal.test/storage";
const key = "quarantine/proofs/staff/10000000-0000-4000-8000-000000000002";
const createdAt = "2026-12-22T10:00:00Z";
const image = { id: "img", kind: "image", sentByDonor: true, createdAt };
const pdf = { id: "pdf", kind: "pdf", sentByDonor: false, createdAt };
const empty = { data: [], nextCursor: null };
const server = setupServer(
  http.get(api + "/donations", () => HttpResponse.json(empty)),
  http.get(api + "/campaigns", () => HttpResponse.json(empty)),
  http.get(list, () => HttpResponse.json({ data: [image, pdf] })),
  http.post(presign, () => HttpResponse.json({ key, uploadUrl })),
  http.put(uploadUrl, () => new HttpResponse(null, { status: 200 })),
);
const donor = {
  id: "10000000-0000-4000-8000-000000000001",
  fullName: "Asha",
  donorCode: "DN-1",
  phone: null,
  email: null,
  country: null,
  city: null,
  gender: null,
  notes: null,
  mine: true,
  createdAt,
  updatedAt: createdAt,
};
const donation = {
  id: "gift",
  recordNo: 7,
  amount: "5000.00",
  currency: "PKR",
  donorName: donor.fullName,
  proofCount: 2,
} as Donation;

beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" });
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:proof"),
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function show(
  ui: React.ReactElement,
  permissions: Permission[] = ["donations:write", "payments:write"],
  readOnly = false,
) {
  const session: MeResponse = {
    user: {
      id: "u",
      email: "test@example.org",
      fullName: "Finance",
      role: "finance",
      roleLabel: "Finance",
      avatarUrl: null,
      mfa: true,
    },
    permissions: ["donors:read", ...permissions],
    dataScope: "own",
    ...(readOnly ? { viewAs: { id: "v", canWrite: false, expiresAt: createdAt } } : {}),
  };
  renderWithQuery(<SessionProvider session={session}>{ui}</SessionProvider>);
  return userEvent.setup({ applyAccept: false });
}

const input = () => screen.getByLabelText(/^Payment proof/, { selector: "input" });
const button = (name: string) => screen.getByRole("button", { name });
const file = () => new File(["%PDF-1.4"], "slip.pdf", { type: "application/pdf" });
function refused(path: string) {
  return HttpResponse.json(
    {
      type: "validation-failed",
      title: "Invalid file",
      status: 422,
      errors: [{ path, message: "Choose a different file" }],
    },
    { status: 422 },
  );
}

async function paymentStep() {
  const user = show(<NewDonationSheet open donor={donor} onOpenChange={vi.fn()} />);
  await user.type(screen.getByLabelText(/^Amount/), "5000");
  await user.click(button("Continue"));
  await user.type(await screen.findByLabelText(/^Transaction ID/), "TX42");
  return user;
}

it.each(["none", "pdf", "image"])("records a new donation with proof choice %s", async (kind) => {
  const sent = vi.fn();
  const signed = vi.fn();
  server.use(
    http.post(presign, async ({ request }) => {
      signed(await request.json());
      return HttpResponse.json({ key, uploadUrl });
    }),
    http.post(api + "/donations", async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json(donation);
    }),
  );
  const user = await paymentStep();
  if (kind !== "none") {
    const source =
      kind === "pdf" ? file() : new File(["original"], "photo.png", { type: "image/png" });
    fireEvent.drop(button("Choose file"), { dataTransfer: { files: [source] } });
    await screen.findByText(/^Uploaded/);
    expect(signed).toHaveBeenCalledWith(
      kind === "pdf"
        ? { mimeType: "application/pdf", bytes: source.size }
        : { mimeType: "image/jpeg", bytes: 8 },
    );
    if (kind === "image")
      expect(screen.getByAltText("Payment proof preview")).toHaveAttribute("src", "blob:proof");
  }
  await user.click(button("Continue"));
  await user.click(button("Save donation"));
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
  if (kind === "none") expect(sent.mock.calls[0]![0]).not.toHaveProperty("proofKey");
  else
    expect(sent.mock.calls[0]![0]).toMatchObject({
      proofKey: key,
      payment: { transactionRef: "TX42" },
    });
});

it("refuses the wrong MIME type and oversized files before requesting an address", async () => {
  const signed = vi.fn();
  server.use(
    http.post(presign, () => {
      signed();
      return HttpResponse.json({ key, uploadUrl });
    }),
  );
  const user = await paymentStep();
  await user.upload(input(), new File(["bad"], "bad.txt", { type: "text/plain" }));
  expect(input()).toHaveAccessibleDescription(/JPEG/);
  expect(button("Continue")).toBeDisabled();
  await user.upload(
    input(),
    new File([new Uint8Array(PROOF_MAX_BYTES + 1)], "big.pdf", { type: "application/pdf" }),
  );
  expect(input()).toHaveAccessibleDescription(/10 MB/);
  expect(signed).not.toHaveBeenCalled();
  await user.click(button("Remove"));
  expect(button("Continue")).toBeEnabled();
});

it("blocks review during upload, retries a 503, and retains payment fields on a rejected proofKey", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  server.use(
    http.post(
      presign,
      async () => {
        await gate;
        return HttpResponse.json(
          { status: 503, type: "storage-unavailable", title: "Storage unavailable" },
          { status: 503 },
        );
      },
      { once: true },
    ),
    http.post(api + "/donations", () => refused("proofKey")),
  );
  const user = await paymentStep();
  await user.upload(input(), file());
  expect(button("Continue")).toBeDisabled();
  expect(screen.getByRole("progressbar")).toBeVisible();
  release();
  await screen.findByText("Storage unavailable");
  await user.click(button("Retry"));
  await screen.findByText(/^Uploaded/);
  await user.click(button("Continue"));
  await user.click(button("Save donation"));
  await screen.findByText("Choose a different file");
  expect(input()).toHaveAccessibleDescription("Choose a different file");
  expect(screen.getByLabelText(/^Transaction ID/)).toHaveValue("TX42");
  expect(screen.getByLabelText(/^Amount/)).toHaveValue("5000");
  expect(screen.getByText("slip.pdf")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(button("Continue")).toBeDisabled();
});

it.each(["New donation", "Add proof"])(
  "shows a scanner outage beside the file in %s and keeps the key",
  async (form) => {
    const adding = form === "Add proof";
    const message =
      "PDF files can't be checked for viruses right now. Try again in a few minutes, or send a photo or screenshot instead.";
    const signed = vi.fn();
    const sent: unknown[] = [];
    server.use(
      http.post(presign, () => {
        signed();
        return HttpResponse.json({ key, uploadUrl });
      }),
      http.post(adding ? list : api + "/donations", async ({ request }) => {
        sent.push(await request.json());
        if (sent.length > 1) return HttpResponse.json(adding ? { data: [image, pdf] } : donation);
        return HttpResponse.json(
          {
            status: 503,
            type: "virus-scan-unavailable",
            title: "The file could not be checked",
            errors: [{ path: adding ? "key" : "proofKey", message }],
          },
          { status: 503 },
        );
      }),
    );
    const user = adding ? show(<PaymentProofsCard donation={donation} />) : await paymentStep();
    if (adding) {
      await screen.findByText(/Sent by the donor/);
      await user.click(button("Add proof"));
    }
    await user.upload(
      await screen.findByLabelText(/^Payment proof/, { selector: "input" }),
      file(),
    );
    await screen.findByText(/^Uploaded/);
    async function save() {
      if (!adding) await user.click(button("Continue"));
      await user.click(button(adding ? "Save proof" : "Save donation"));
    }
    await save();
    await screen.findByText(message);
    expect(input()).toHaveAccessibleDescription(message);
    if (!adding) expect(screen.getByLabelText(/^Transaction ID/)).toHaveValue("TX42");
    await save();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toEqual(sent[1]);
    expect(signed).toHaveBeenCalledOnce();
  },
);

it("replaces the key, then reuses the new one after duplicate confirmation without another upload", async () => {
  const second = key.replace(/2$/, "3");
  const signed = vi.fn();
  const sent = vi.fn();
  server.use(
    http.post(presign, () => {
      signed();
      return HttpResponse.json({ key: signed.mock.calls.length === 1 ? key : second, uploadUrl });
    }),
    http.post(api + "/donations", async ({ request }) => {
      sent(await request.json(), request.headers.get("Idempotency-Key"));
      if (sent.mock.calls.length === 1)
        return HttpResponse.json(
          {
            status: 409,
            type: "possible-duplicate",
            title: "Duplicate",
            detail: "Check the previous donation.",
          },
          { status: 409 },
        );
      return HttpResponse.json(donation);
    }),
  );
  const user = await paymentStep();
  await user.upload(input(), file());
  await screen.findByText(/^Uploaded/);
  await user.upload(input(), new File(["other"], "another.pdf", { type: "application/pdf" }));
  await screen.findByText(/^Uploaded/);
  await user.click(button("Continue"));
  await user.click(button("Save donation"));
  await user.click(await screen.findByRole("button", { name: "Save anyway" }));
  await waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
  expect(signed).toHaveBeenCalledTimes(2);
  expect(sent.mock.calls[0]![0]).toMatchObject({ proofKey: second, warnIfDuplicate: true });
  expect(sent.mock.calls[1]![0]).toMatchObject({ proofKey: second });
  expect(sent.mock.calls[1]![0]).not.toHaveProperty("warnIfDuplicate");
  expect(sent.mock.calls[1]![1]).toBe(sent.mock.calls[0]![1]);
});

it("opens only amounts with proofs, recovers from a failed image and navigates to an inline PDF", async () => {
  const user = show(
    <>
      <DonationAmount donation={donation} />
      <DonationAmount donation={{ ...donation, proofCount: 0 }} />
    </>,
  );
  const amount = button("View payment proof, PKR 5,000.00");
  expect(screen.getAllByText("PKR 5,000.00")).toHaveLength(2);
  await user.click(amount);
  const preview = await screen.findByAltText("Payment proof");
  expect(preview).toHaveAttribute("src", "/bff/donations/gift/proofs/img/file");
  expect(screen.getByText(/Sent by the donor/)).toBeVisible();
  fireEvent.error(preview);
  await user.click(button("Retry"));
  fireEvent.load(screen.getByAltText("Payment proof"));
  await user.click(button("Enlarge"));
  expect(button("Fit to window")).toBeVisible();
  await user.click(button("Next"));
  const frame = screen.getByTitle("Payment proof PDF");
  expect(frame).toHaveAttribute("src", "/bff/donations/gift/proofs/pdf/file");
  expect(frame).not.toHaveAttribute("sandbox");
  expect(screen.getByRole("link")).toHaveAttribute("href", frame.getAttribute("src"));
  expect(screen.getByText(/Added by staff/)).toBeVisible();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(amount).toHaveFocus());
});

it.each([
  { permissions: [], readOnly: false, add: false },
  { permissions: ["records:remove"], readOnly: false, add: false },
  { permissions: ["donations:write"], readOnly: false, add: true },
  { permissions: ["donations:write", "records:remove"], readOnly: true, add: false },
] satisfies { permissions: Permission[]; readOnly: boolean; add: boolean }[])(
  "gates proof controls for %o",
  async ({ permissions, readOnly, add }) => {
    const user = show(<PaymentProofsCard donation={donation} />, permissions, readOnly);
    const opener = await screen.findByRole("button", { name: /^PDF/ });
    expect(!!screen.queryByRole("button", { name: "Add proof" })).toBe(add);
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    await user.click(opener);
    expect(await screen.findByText("2 of 2")).toBeVisible();
  },
);

it("maps key errors in Add proof and requires confirmation before deletion", async () => {
  const removed = vi.fn();
  server.use(
    http.post(list, () => refused("key")),
    http.delete(list + "/img", () => {
      removed();
      return new HttpResponse(null, { status: 204 });
    }),
  );
  const user = show(<PaymentProofsCard donation={donation} />, [
    "donations:write",
    "records:remove",
  ]);
  await screen.findByText(/Sent by the donor/);
  await user.click(button("Add proof"));
  await user.upload(await screen.findByLabelText(/^Payment proof/, { selector: "input" }), file());
  await screen.findByText(/^Uploaded/);
  await user.click(button("Save proof"));
  await screen.findByText("Choose a different file");
  expect(input()).toHaveAccessibleDescription("Choose a different file");
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(button("Save proof")).toBeDisabled();
  await user.click(button("Cancel"));
  await user.click(button("Remove Image · 1"));
  expect(removed).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(removed).toHaveBeenCalledOnce());
});

it("disables adding when the donation has reached its proof limit", async () => {
  server.use(
    http.get(list, () =>
      HttpResponse.json({
        data: Array.from({ length: PROOFS_PER_DONATION }, (_, id) => ({
          ...image,
          id: String(id),
        })),
      }),
    ),
  );
  show(<PaymentProofsCard donation={donation} />);
  await screen.findByText(/Limit reached/);
  expect(button("Add proof")).toBeDisabled();
});
