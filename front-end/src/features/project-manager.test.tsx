import { chooseOption, openChoices, typeDate } from "@/test/controls";
import type { ReactElement } from "react";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { Donation, Payment, MeResponse, Permission, Allocation } from "@hope/shared";
import { SessionProvider } from "@/components/shell/session-context";
import { renderWithQuery } from "@/test/render";
import { DonorFormSheet } from "./donors/components/donor-form-sheet";
import { LookupsProvider } from "@/components/shell/lookups-context";
import { TEST_LOOKUPS } from "@/test/lookups";
import { DonorsView } from "./donors/components/donors-view";
import { DonationsView } from "./donations/components/donations-view";
import { PaymentsView } from "./payments/components/payments-view";
import { DonorDetailView } from "./donors/components/donor-detail-view";
import { DonationDetailView } from "./donations/components/donation-detail-view";
import { EditDonationSheet } from "./donations/components/edit-donation-sheet";
import { RecordPaymentDialog } from "./payments/components/record-payment-dialog";
import { CorrectPaymentDialog } from "./payments/components/correct-payment-dialog";
import { ChangeAllocationDialog } from "./allocations/components/change-allocation-dialog";
import { ProjectDetailView } from "./projects/components/project-detail-view";
import { IssueReceiptDialog } from "./receipts/components/receipt-dialogs";
import { ReceiptsView } from "./receipts/components/receipts-view";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
}));
const api = "https://portal.test/bff";
const server = setupServer(http.get(api + "/donations/gift/proofs", () => HttpResponse.json({ data: [] })));
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const at = "2026-12-21T08:00:00Z";
const date = "2026-12-21";
const donor = { donorName: "Sana", donorId: "d1", donorCode: "DN-1" };
const donation: Donation = {
  ...donor,
  id: "gift",
  projectNameCode: null,
  projectNameLabel: null,
  projectTypeCode: null,
  projectTypeLabel: null,
  recordNo: 42,
  donationDate: date,
  currency: "PKR",
  amount: "100.00",
  amountPaid: "40.00",
  amountRemaining: "60.00",
  amountAllocated: "80.00",
  amountUnallocated: "20.00",
  status: "partially_paid",
  campaignId: null,
  campaignName: null,
  purpose: "Water",
  beneficiaryName: null,
  notes: null,
  paymentMode: "installment",
  source: null,
  sourceLabel: null,
  referenceCode: null,
  receivedVia: null,
  projects: ["Pump"],
  paidVia: "cash",
  receiptNo: "RCPT-1",
  recordedBy: null,
  createdAt: at,
  updatedAt: at,
};
const payment: Payment = {
  id: "p1",
  donationId: donation.id,
  method: "old_bank",
  amount: "40.00",
  currency: "PKR",
  paymentDate: date,
  transactionRef: "OLD",
  isReversed: false,
  createdAt: at,
};
const allocation: Allocation = {
  ...donor,
  id: "a1",
  donationId: donation.id,
  projectId: "pr",
  projectTitle: "Pump",
  projectCode: "HP-1",
  amount: "80.00",
  currency: "PKR",
  allocatedAt: at,
};
function show(ui: ReactElement, extra: Permission[] = [], readOnly = false) {
  const session: MeResponse = {
    user: {
      id: "u",
      email: "pm@example.org",
      fullName: "Manager",
      role: "project_manager",
      roleLabel: "Project manager",
      avatarUrl: null,
      mfa: true,
    },
    permissions: [
      "donors:read",
      "donors:write",
      "donations:write",
      "payments:write",
      "projects:read",
      "projects:write",
      "reports:generate",
      "allocations:write",
      "receipts:issue",
      ...extra,
    ],
    dataScope: "own",
    ...(readOnly ? { viewAs: { id: "v", canWrite: false, expiresAt: at } } : {}),
  };
  renderWithQuery(
    <NuqsTestingAdapter>
      <SessionProvider session={session}>{ui}</SessionProvider>
    </NuqsTestingAdapter>,
  );
  return userEvent.setup();
}
function get(path: string, body: object) {
  server.use(http.get(api + path, () => HttpResponse.json(body)));
}
function patches(path: string, response?: () => Response) {
  const sent = vi.fn();
  server.use(
    http.patch(api + path, async ({ request }) => {
      sent(await request.json());
      return response?.() ?? HttpResponse.json({});
    }),
  );
  return sent;
}
const save = () => screen.getByRole("button", { name: "Save changes" });
const empty = { data: [], nextCursor: null };

it.each([false, true])(
  "donor grid shows Edit and gates Remove with records:remove = %s",
  async (remove) => {
    get("/donors", {
      ...empty,
      data: [{ id: "d1", mine: true, fullName: "Sana", donorCode: "DN-1", createdAt: at }],
    });
    get("/donor-link-requests", empty);
    const user = show(<DonorsView />, remove ? ["records:remove"] : []);
    await user.click(await screen.findByRole("button", { name: "Actions for Sana" }));
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeVisible();
    expect(!!screen.queryByRole("menuitem", { name: "Remove" })).toBe(remove);
  },
);

it.each([false, true])("donor editing stays available with records:remove = %s", async (remove) => {
  get("/donors/d1", { id: "d1", mine: true, fullName: "Sana", donorCode: "DN-1", createdAt: at });
  get("/donors/d1/timeline", { events: [] });
  get("/donors/d1/portal-access", { status: "none", pendingRequests: [], canManage: true });
  get("/donations", empty);
  show(<DonorDetailView id="d1" />, remove ? ["records:remove"] : []);
  expect(await screen.findByRole("button", { name: "Edit" })).toBeVisible();
  expect(!!screen.queryByRole("button", { name: "Remove" })).toBe(remove);
});

function projectData(status: string) {
  get("/projects/pr", {
    id: "pr",
    title: "Pump",
    projectCode: "HP-1",
    status,
    latitude: null,
    longitude: null,
    currency: "PKR",
    estimatedCost: "100.00",
    allocated: "80.00",
    allocatedReceived: "40.00",
    progress: 10,
    donorCount: 1,
    createdAt: at,
    updatedAt: at,
  });
  get("/projects/pr/videos", { data: [] });
  get("/projects/pr/uploads", { data: [] });
  get("/projects/pr/images", {
    data: [{ id: "image", stage: "before", urls: { thumb: "/test.png" }, caption: "Site" }],
  });
  get("/projects/pr/beneficiaries", { data: [{ id: "b", headOfFamily: "Ali" }] });
  get("/allocations", { ...empty, data: [allocation] });
}
it.each([false, true])(
  "project upload and beneficiary edits remain available with records:remove = %s",
  async (remove) => {
    projectData("planned");
    const user = show(<ProjectDetailView id="pr" />, remove ? ["records:remove"] : []);
    expect(await screen.findByRole("button", { name: "Edit beneficiary Ali" })).toBeVisible();
    expect(await screen.findByRole("button", { name: "View Site" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Before" }));
    expect(screen.getByRole("button", { name: "Choose files" })).toBeEnabled();
    expect(!!screen.queryByRole("button", { name: "Remove photo" })).toBe(remove);
    expect(!!screen.queryByRole("button", { name: "Remove beneficiary Ali" })).toBe(remove);
    expect(await screen.findByRole("button", { name: "Change amount" })).toBeVisible();
  },
);
it.each([false, true])(
  "closed projects require allocations:reduce to change funding (%s)",
  async (reduce) => {
    projectData("completed");
    show(<ProjectDetailView id="pr" />, reduce ? ["allocations:reduce"] : []);
    await screen.findByRole("link", { name: "Sana" });
    expect(!!screen.queryByRole("button", { name: "Change amount" })).toBe(reduce);
  },
);
function donationData() {
  get("/donations/gift", {
    ...donation,
    payments: [payment, { ...payment, id: "p2", isReversed: true }],
  });
  get("/donations/gift/media", {
    data: [{ id: "pic", kind: "image", caption: "Site", url: "/pic.png", thumbUrl: "/pic.png" }],
  });
}
it.each([false, true])(
  "only active payments offer correction and the receipt lock explains who can void it (%s)",
  async (elevated) => {
    donationData();
    const user = show(
      <DonationDetailView id="gift" />,
      elevated ? ["records:remove", "receipts:void"] : [],
    );
    expect(await screen.findByRole("button", { name: "Correct details" })).toBeDisabled();
    expect(
      screen.getByText(elevated ? /Void the receipt first/ : /Ask someone who can void receipts/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Reverse payment/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).toBeVisible();
    expect(
      screen.getByLabelText("Choose photos or videos to share with the donor"),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Open photo: Site" }));
    expect(!!within(screen.getByRole("dialog")).queryByRole("button", { name: "Remove" })).toBe(
      elevated,
    );
  },
);
it("hides all three edits in a read-only view", async () => {
  projectData("planned");
  donationData();
  show(
    <>
      <DonationDetailView id="gift" />
      <ProjectDetailView id="pr" />
    </>,
    ["allocations:reduce", "records:remove"],
    true,
  );
  await screen.findByText("RCPT-1");
  await screen.findByRole("table", { name: "Donations allocated to Pump" });
  await screen.findByRole("button", { name: "Open photo: Site" });
  expect(
    screen.queryAllByRole("button", { name: /^(Edit|Change amount|Correct details|Remove)/ }),
  ).toHaveLength(0);
});
it("never offers the previous donor's payment while the chosen donor loads", async () => {
  get("/donors", {
    ...empty,
    data: [
      { id: "d1", fullName: "Sana", donorCode: "DN-1" },
      { id: "d2", fullName: "Noor", donorCode: "DN-2" },
    ],
  });
  const requested = vi.fn();
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  server.use(
    http.get(api + "/donations", async ({ request }) => {
      const id = new URL(request.url).searchParams.get("donorId");
      requested(id);
      if (id === "d2") await pending;
      return HttpResponse.json({
        ...empty,
        data:
          id === "d2"
            ? [{ ...donation, id: "other", donorId: id, donorName: "Noor", donorCode: "DN-2" }]
            : [donation],
      });
    }),
  );
  const user = show(<IssueReceiptDialog open onOpenChange={vi.fn()} />);
  const picker = screen.getByRole("combobox", { name: /^Donor/ });
  const select = screen.getByLabelText("Donation");
  await user.click(picker);
  await user.click(await screen.findByRole("option", { name: /Sana/ }));
  await waitFor(() => expect(select).toBeEnabled());
  expect(requested).toHaveBeenCalledExactlyOnceWith("d1");
  await chooseOption(user, select, "gift");
  await user.click(picker);
  await user.click(await screen.findByRole("option", { name: /Noor/ }));
  try {
    await waitFor(() => expect(requested).toHaveBeenCalledWith("d2"));
    expect(select).toBeDisabled();
    expect(select).toHaveValue("");
    expect(select).toHaveTextContent("Loading donations…");
    expect(screen.getByRole("button", { name: "Issue receipt" })).toBeDisabled();
  } finally {
    release();
  }
  await waitFor(() => expect(select).toBeEnabled());
  const available = await openChoices(user, select);
  expect(available.map(row => row.dataset.option)).toEqual(["", "other"]);
  await user.keyboard("{Escape}");
  await chooseOption(user, select, "other");
  expect(screen.getByRole("button", { name: "Issue receipt" })).toBeEnabled();
});

it("allows issue and all receipt delivery options without void", async () => {
  get("/receipts", {
    ...empty,
    data: [
      {
        ...donor,
        id: "r",
        receiptNo: "RCPT-1",
        donationId: "gift",
        status: "issued",
        pdfReady: true,
        donorHasPhone: true,
        donorHasEmail: true,
        amount: "40.00",
        currency: "PKR",
        issuedOn: date,
      },
    ],
  });
  const user = show(<ReceiptsView />);
  await user.click(await screen.findByRole("button", { name: "Actions for RCPT-1" }));
  expect(screen.getByText("Issue receipt")).toBeInTheDocument();
  for (const name of [/Preview/, /Download/, /Email to donor/, /Send on WhatsApp/])
    expect(screen.getByRole("menuitem", { name })).not.toHaveAttribute("data-disabled");
  expect(screen.queryByRole("menuitem", { name: "Void" })).toBeNull();
});

it("refreshes the grid and detail after changing a donation", async () => {
  let current = donation;
  get("/campaigns", empty);
  get("/donations/gift/media", empty);
  server.use(
    http.get(api + "/donations", () => HttpResponse.json({ ...empty, data: [current] })),
    http.get(api + "/donations/gift", () => HttpResponse.json({ ...current, payments: [] })),
    http.patch(api + "/donations/gift", async ({ request }) => {
      const body = await request.json();
      current = { ...donation, ...(body as Partial<Donation>) };
      return HttpResponse.json(current);
    }),
  );
  const user = show(
    <>
      <DonationsView />
      <DonationDetailView id="gift" />
    </>,
  );
  await user.click(await screen.findByRole("button", { name: "Actions for donation 42" }));
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  const input = await screen.findByLabelText(/^Purpose/);
  await user.clear(input);
  await user.type(input, "New pump");
  await user.click(save());
  await waitFor(() => expect(screen.getAllByText("New pump")).toHaveLength(2));
});
it("a reversed payment has no correction or reversal on the grid", async () => {
  get("/payments", { ...empty, data: [{ ...payment, ...donor, isReversed: true }] });
  const user = show(<PaymentsView />);
  await user.click(await screen.findByRole("button", { name: "Actions for payment from Sana" }));
  expect(screen.queryByRole("menuitem", { name: /Correct details|Reverse payment/ })).toBeNull();
});
it("saves only changed donation fields and clears optional text", async () => {
  get("/campaigns", empty);
  const sent = patches("/donations/gift");
  const close = vi.fn();
  const user = show(<EditDonationSheet donation={donation} onClose={close} />);
  expect(screen.getByText(/At least PKR 80.00/)).toBeVisible();
  expect(screen.getByText(/Receipt RCPT-1/)).toBeVisible();
  await user.clear(screen.getByLabelText(/^Purpose/));
  await user.type(screen.getByLabelText(/^Notes/), "New note");
  await user.click(save());
  await waitFor(() => expect(sent).toHaveBeenCalledWith({ notes: "New note", purpose: null }));
  expect(close).toHaveBeenCalled();
});
it("closes an unchanged donation without a PATCH", async () => {
  get("/campaigns", empty);
  const sent = patches("/donations/gift");
  const close = vi.fn();
  const user = show(
    <EditDonationSheet donation={{ ...donation, paymentMode: null }} onClose={close} />,
  );
  await user.click(save());
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(sent).not.toHaveBeenCalled();
});
const retired = {
  ...donation,
  projectNameCode: "old",
  projectNameLabel: "Old name",
  projectTypeCode: "disabled",
  projectTypeLabel: "Old type",
};
it("keeps switched-off project choices visible and out of unrelated edits", async () => {
  get("/campaigns", empty);
  const sent = patches("/donations/gift");
  const user = show(<EditDonationSheet donation={retired} onClose={vi.fn()} />);
  expect(screen.getByText("Old name")).toBeVisible();
  expect(screen.getByText("Old type")).toBeVisible();
  expect(screen.getByText("This doesn't move money between projects.")).toBeVisible();
  await user.type(screen.getByLabelText(/^Notes/), "Thanks");
  await user.click(save());
  await waitFor(() => expect(sent).toHaveBeenCalledWith({ notes: "Thanks" }));
});

it.each([
  ["water", "water", "water_bottles"],
  ["gaza", "gaza", null],
  ["", null, null],
])(
  "changes the saved project to '%s' without moving money",
  async (code, projectNameCode, projectTypeCode) => {
    get("/campaigns", empty);
    const sent = patches("/donations/gift");
    const user = show(<EditDonationSheet donation={retired} onClose={vi.fn()} />);
    await chooseOption(user, screen.getByRole("combobox", { name: /^Project\s*Optional/ }), code!);
    await user.click(save());
    await waitFor(() => expect(sent).toHaveBeenCalledWith({ projectNameCode, projectTypeCode }));
  },
);

it("puts the API donation error on Amount", async () => {
  get("/campaigns", empty);
  patches("/donations/gift", () =>
    HttpResponse.json(
      {
        status: 422,
        title: "Invalid",
        type: "validation-failed",
        errors: [{ path: "amount", message: "Already allocated" }],
      },
      { status: 422 },
    ),
  );
  const user = show(<EditDonationSheet donation={donation} onClose={vi.fn()} />);
  const amount = screen.getByLabelText(/^Amount/);
  await user.clear(amount);
  await user.type(amount, "10");
  await user.click(save());
  await screen.findByText("Already allocated");
  expect(amount).toHaveAttribute("aria-invalid", "true");
});
it("keeps a retired payment method visible and corrects payment details without the amount", async () => {
  const sent = patches("/payments/p1");
  const user = show(<CorrectPaymentDialog payment={payment} onClose={vi.fn()} />);
  const method = screen.getByLabelText(/^Paid Via/);
  expect(method).toHaveValue("old_bank");
  expect(screen.queryByLabelText(/^Amount/)).toBeNull();
  await chooseOption(user, method, "cash");
  await user.clear(screen.getByLabelText(/^Transaction ID/));
  await typeDate(user, screen.getByLabelText(/^Date of payment/), "2026-12-15");
  await user.click(save());
  await waitFor(() =>
    expect(sent).toHaveBeenCalledWith({
      method: "cash",
      paymentDate: "2026-12-15",
      transactionRef: null,
    }),
  );
});
it("keeps the 409 in the payment dialog on the grid", async () => {
  get("/payments", { ...empty, data: [{ ...payment, ...donor }] });
  const sent = patches("/payments/p1", () =>
    HttpResponse.json(
      {
        status: 409,
        title: "Conflict",
        type: "conflict",
        detail: "Receipt RCPT-1 already issued.",
      },
      { status: 409 },
    ),
  );
  const user = show(<PaymentsView />);
  await user.click(await screen.findByRole("button", { name: "Actions for payment from Sana" }));
  expect(screen.queryByRole("menuitem", { name: "Reverse payment" })).toBeNull();
  await user.click(screen.getByRole("menuitem", { name: "Correct details" }));
  await user.clear(await screen.findByLabelText(/^Transaction ID/));
  await user.click(save());
  expect(
    await within(screen.getByRole("dialog")).findByText("Receipt RCPT-1 already issued."),
  ).toBeVisible();
  expect(sent).toHaveBeenCalledWith({ transactionRef: null });
});
it("rejects a reduction locally and submits the increased total", async () => {
  const sent = patches("/allocations/a1");
  const user = show(<ChangeAllocationDialog allocation={allocation} onClose={vi.fn()} />);
  const amount = screen.getByLabelText(/^New total/);
  await user.clear(amount);
  await user.type(amount, "79.99");
  await user.click(save());
  expect(await screen.findByText(/at least as high/)).toBeVisible();
  expect(sent).not.toHaveBeenCalled();
  await user.clear(amount);
  await user.type(amount, "80.01");
  await user.click(save());
  await waitFor(() => expect(sent).toHaveBeenCalledWith({ amount: "80.01" }));
});

it("allows a reduction with allocations:reduce and displays a project funding refusal", async () => {
  const sent = patches("/allocations/a1", () =>
    HttpResponse.json(
      {
        status: 422,
        title: "Insufficient funding",
        type: "project-needs-funds",
        detail: "The project needs these funds.",
      },
      { status: 422 },
    ),
  );
  const user = show(<ChangeAllocationDialog allocation={allocation} onClose={vi.fn()} />, [
    "allocations:reduce",
  ]);
  const amount = screen.getByLabelText(/^New total/);
  await user.clear(amount);
  await user.type(amount, "70");
  await user.click(save());
  expect(await screen.findByText("The project needs these funds.")).toBeVisible();
  expect(sent).toHaveBeenCalledWith({ amount: "70" });
});

it("checks again after Go back and confirms only the current payment with the original key", async () => {
  const calls: { key: string | null; body: unknown }[] = [];
  const close = vi.fn();
  server.use(
    http.post(api + "/donations/gift/payments", async ({ request }) => {
      calls.push({ key: request.headers.get("Idempotency-Key"), body: await request.json() });
      return calls.length <= 2
        ? HttpResponse.json(
            {
              status: 409,
              type: "possible-duplicate",
              title: "Duplicate",
              detail: "Check today's payment.",
            },
            { status: 409 },
          )
        : HttpResponse.json({ donation, payment });
    }),
  );
  const user = show(<RecordPaymentDialog donation={donation} open onOpenChange={close} />);
  const amount = screen.getByLabelText(/^Amount/);
  const submit = screen.getByRole("button", { name: "Record payment" });
  await user.type(amount, "10");
  await user.click(submit);
  expect(await screen.findByRole("alertdialog")).toHaveAccessibleDescription(
    "Check today's payment.",
  );
  expect(screen.getByText("Go back")).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(amount).toHaveValue("10");
  await user.clear(amount);
  await user.type(amount, "12");
  await user.click(submit);
  await user.click(await screen.findByText("Save anyway"));
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(calls).toHaveLength(3);
  expect(calls[0]?.key).toBeTruthy();
  expect(new Set(calls.map((x) => x.key)).size).toBe(1);
  expect(calls[0]?.body).toMatchObject({ amount: "10", warnIfDuplicate: true });
  expect(calls[2]?.body).not.toHaveProperty("warnIfDuplicate");
  expect(calls[1]?.body).toEqual({
    ...(calls[2]!.body as object),
    warnIfDuplicate: true,
    amount: "12",
  });
});

const changed = () =>
  HttpResponse.json(
    { type: "record-changed", status: 409, title: "Changed", detail: "This record was edited." },
    { status: 409 },
  );
const loadLatest = () => screen.findByRole("button", { name: "Load the latest details" });

it("loads a donor's new city while preserving the operator's name edit", async () => {
  const original = {
    id: "d1",
    fullName: "Sana",
    phone: "03001234567",
    donorCode: "DN-1",
    gender: null,
    email: null,
    country: null,
    city: null,
    notes: null,
    mine: true,
    createdAt: at,
    updatedAt: at,
    revision: 1,
  };
  const latest = { ...original, city: "Karachi", fullName: "Sana Ahmed", revision: 2 };
  get("/donors/d1", latest);
  let first = true;
  const sent = patches("/donors/d1", () => {
    if (first) {
      first = false;
      return changed();
    }
    return HttpResponse.json(latest);
  });
  const user = show(<DonorFormSheet open donor={original} onOpenChange={vi.fn()} />);
  await user.type(screen.getByLabelText(/^Full name/), " Khan");
  await user.click(save());
  await user.click(await loadLatest());
  expect(await screen.findByText("Now: Sana Ahmed")).toBeVisible();
  expect(screen.getByLabelText(/^City/)).toHaveValue("Karachi");
  await user.click(save());
  await waitFor(() =>
    expect(sent.mock.calls[1]?.[0]).toMatchObject({
      fullName: "Sana Khan",
      city: "Karachi",
      expectedRevision: 2,
    }),
  );
  expect(sent.mock.calls[0]?.[0]).toMatchObject({ expectedRevision: 1 });
});

it("compares a retried donation with the loaded baseline and retains the chosen project and type", async () => {
  get("/campaigns", empty);
  get("/donations/gift", {
    ...donation,
    revision: 6,
    notes: "Colleague",
    purpose: "Updated purpose",
    projectNameCode: "gaza",
    projectNameLabel: "Gaza",
  });
  let first = true;
  const sent = patches("/donations/gift", () => {
    if (first) {
      first = false;
      return changed();
    }
    return HttpResponse.json(donation);
  });
  const user = show(
    <EditDonationSheet donation={{ ...donation, revision: 5 }} onClose={vi.fn()} />,
  );
  await user.type(screen.getByLabelText(/^Notes/), "Mine");
  await chooseOption(user, screen.getByRole("combobox", { name: /^Project\s*Optional/ }), "water");
  await user.click(save());
  await user.click(await loadLatest());
  expect(await screen.findByText("Now: Colleague")).toBeVisible();
  expect(screen.getByText("Now: Gaza")).toBeVisible();
  expect(screen.getByLabelText(/^Purpose/)).toHaveValue("Updated purpose");
  expect(screen.getByText("Water Bottles")).toBeVisible();
  await user.click(save());
  await waitFor(() =>
    expect(sent.mock.calls[1]?.[0]).toEqual({
      expectedRevision: 6,
      notes: "Mine",
      projectNameCode: "water",
      projectTypeCode: "water_bottles",
    }),
  );
  expect(sent.mock.calls[0]?.[0]).toMatchObject({ expectedRevision: 5 });
});

it("focuses a missing Project Type before saving a donation edit", async () => {
  get("/campaigns", empty);
  const user = show(
    <LookupsProvider
      lookups={{
        ...TEST_LOOKUPS,
        projectTypes: [
          ...TEST_LOOKUPS.projectTypes,
          { code: "well", label: "Well", projectCode: "water", serialSeries: null },
        ],
      }}
    >
      <EditDonationSheet donation={donation} onClose={vi.fn()} />
    </LookupsProvider>,
  );
  await chooseOption(user, screen.getByRole("combobox", { name: /^Project\s*Optional/ }), "water");
  await user.click(save());
  await screen.findByText("Choose a project type");
  expect(screen.getByRole("combobox", { name: "Project Type" })).toHaveFocus();
});

it("reloads the individual payment from the donation and keeps the draft reference", async () => {
  get("/donations/gift", {
    ...donation,
    payments: [
      { ...payment, id: "other" },
      { ...payment, method: "cash", revision: 3, transactionRef: "New reference" },
    ],
  });
  let first = true;
  const sent = patches("/payments/p1", () => {
    if (first) {
      first = false;
      return changed();
    }
    return HttpResponse.json({ payment, donation });
  });
  const user = show(
    <CorrectPaymentDialog payment={{ ...payment, revision: 2 }} onClose={vi.fn()} />,
  );
  await user.type(screen.getByLabelText(/^Transaction ID/), "123");
  await user.click(save());
  await user.click(await loadLatest());
  expect(await screen.findByText("Now: New reference")).toBeVisible();
  expect(screen.getByLabelText(/^Paid Via/)).toHaveValue("cash");
  await user.click(save());
  await waitFor(() =>
    expect(sent.mock.calls[1]?.[0]).toEqual({ transactionRef: "OLD123", expectedRevision: 3 }),
  );
  expect(sent.mock.calls[0]?.[0]).toMatchObject({ expectedRevision: 2 });
});
