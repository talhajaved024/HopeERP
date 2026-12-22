import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { DonationSubmission, MeResponse, SubmissionMatch } from "@hope/shared";
import { visiblePages } from "@/components/shell/nav";
import { SessionProvider } from "@/components/shell/session-context";
import { renderWithQuery } from "@/test/render";
import { FormLink } from "./form-link";
import { SubmissionsView } from "./submissions-view";
import { SubmissionDetail } from "./submission-detail";

const api = "https://portal.test/bff/donation-submissions";
const link = "https://portal.test/bff/donation-form-link";
const createdAt = "2026-12-22T10:00:00Z";
const session: MeResponse = {
  user: {
    id: "u",
    email: "staff@example.org",
    fullName: "Staff",
    role: "finance",
    roleLabel: "Finance",
    avatarUrl: null,
    mfa: true,
  },
  permissions: ["donors:write", "donations:write", "payments:write"],
  dataScope: "own",
};
const readOnly = { ...session, viewAs: { id: "v", canWrite: false, expiresAt: createdAt } };
const match: SubmissionMatch = {
  donorCode: "DN-000001",
  donorId: "10000000-0000-4000-8000-000000000001",
  fullName: "Mina Ali",
  by: "phone",
};
const initial: DonationSubmission = {
  id: "s",
  status: "pending",
  channel: "link",
  createdAt,
  donor: {
    phone: "03001234567",
    fullName: "Mina",
    email: "mina@example.org",
    country: "PK",
    gender: "female",
    city: "Lahore",
  },
  matches: [],
  amount: "2500.00",
  currency: "PKR",
  purpose: "Support",
  beneficiaryName: null,
  projectNameCode: "water",
  projectNameLabel: "Water",
  projectTypeCode: null,
  projectTypeLabel: null,
  paymentMode: "full",
  payment: {
    amount: "2500.00",
    method: "cash",
    paymentDate: "2026-12-22",
    transactionRef: "ABC012",
  },
  proofKind: "image",
  representative: "Staff",
  decidedAt: null,
  decidedByName: null,
  decisionNote: null,
  recorded: null,
};
const portal: DonationSubmission = {
  ...initial,
  channel: "portal",
  representative: null,
  matches: [{ ...match, by: "account" }],
  donor: { phone: null, fullName: null, email: null, country: null, gender: null, city: null },
};
const accepted: DonationSubmission = {
  ...initial,
  status: "accepted",
  recorded: {
    donationId: "gift",
    recordNo: 61,
    donorCode: match.donorCode,
    donorId: match.donorId,
    donorName: match.fullName,
  },
};
const detail = api + "/s";
const server = setupServer(http.get(link, () => HttpResponse.json({ link: null })));
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function show(ui: React.ReactElement, person = session) {
  const user = userEvent.setup();
  renderWithQuery(
    <SessionProvider session={person}>
      <NuqsTestingAdapter hasMemory>{ui}</NuqsTestingAdapter>
    </SessionProvider>,
  );
  return user;
}
function record(s: DonationSubmission, person = session) {
  server.use(http.get(detail, () => HttpResponse.json(s)));
  return show(<SubmissionDetail id="s" />, person);
}
const button = (name: string) => screen.getByRole("button", { name });
const problem = (type: string, detail: string) =>
  HttpResponse.json({ status: 409, type, title: "Conflict", detail }, { status: 409 });

it("requires both permissions for navigation and places submissions directly after Donations", () => {
  const hasPage = (permissions: MeResponse["permissions"]) =>
    visiblePages(permissions).some((i) => i.href === "/donations/submissions");
  expect(hasPage(["donors:write"])).toBe(false);
  expect(hasPage(["donations:write"])).toBe(false);
  const pages = visiblePages(["donors:read", "donors:write", "donations:write"]);
  expect(pages[pages.findIndex((i) => i.href === "/donations") + 1]?.label).toBe(
    "Donor submissions",
  );
  expect(new Set(pages.map((p) => p.shortcut)).size).toBe(pages.length);
});

it("creates, copies and shares the current link and confirms replacement and switch-off", async () => {
  let version = 0;
  const url = () => "https://portal.test/give/test-donation-link-" + version;
  const result = () => HttpResponse.json({ link: version ? { url: url(), createdAt } : null });
  server.use(
    http.get(link, result),
    http.post(link, () => {
      version++;
      return result();
    }),
    http.post(link + "/close", () => {
      version = 0;
      return result();
    }),
  );
  const user = show(<FormLink />);
  await user.click(await screen.findByText("Create my link"));
  const copy = vi.spyOn(navigator.clipboard, "writeText");
  await user.click(await screen.findByText("Copy"));
  expect(copy).toHaveBeenCalledWith(url());
  expect(screen.getByText("Share on WhatsApp")).toHaveAttribute(
    "href",
    "https://wa.me/?text=" + encodeURIComponent(url()),
  );
  await user.click(button("New link"));
  expect(screen.getByText(/old link stops working/)).toBeVisible();
  await user.click(within(screen.getByRole("alertdialog")).getByText("New link"));
  await screen.findByText(/test-donation-link-2/);
  await user.click(button("Switch off"));
  await user.click(within(screen.getByRole("alertdialog")).getByText("Switch off"));
  await screen.findByText("Create my link");
});

it("labels portal submissions, opens the proof, filters by status and hides link controls in a read-only view", async () => {
  const urls: string[] = [];
  server.use(
    http.get(api, ({ request }) => {
      urls.push(request.url);
      return HttpResponse.json({ data: urls.length === 1 ? [portal] : [], nextCursor: null });
    }),
  );
  const user = show(<SubmissionsView />, readOnly);
  expect(await screen.findByText("Donor portal")).toBeVisible();
  expect(screen.getByText("Mina Ali")).toHaveAttribute(
    "href",
    "/view-as/v/donations/submissions/s",
  );
  expect(screen.getByText("Not assigned")).toBeVisible();
  expect(screen.queryByText("Your link")).toBeNull();
  await user.click(button("View payment proof, PKR 2,500.00"));
  expect(await screen.findByText("Open in a new tab")).toHaveAttribute(
    "href",
    "/bff/donation-submissions/s/proof/file",
  );
  await user.keyboard("{Escape}");
  await user.click(button("Rejected"));
  await screen.findByText("No submissions");
  expect(urls.at(-1)).toContain("status=rejected");
  expect(urls.at(-1)).toContain("limit=20");
});

it("shows the account donor and ownership hint, with no typed contact details or read-only decisions", async () => {
  record(portal, readOnly);
  await screen.findByText(/whoever accepts/);
  expect(screen.getByText(match.donorCode).closest("a")).toHaveAttribute(
    "href",
    "/view-as/v/donors/" + match.donorId,
  );
  expect(screen.queryByText("Phone number")).toBeNull();
  expect(screen.queryByText("New donor")).toBeNull();
  expect(screen.queryByText("Accept")).toBeNull();
  expect(screen.queryByText("Reject")).toBeNull();
});

it("explains the missing payments permission and allows rejection with an internal note", async () => {
  let note: unknown;
  let current = portal;
  const user = record(portal, { ...session, permissions: ["donors:write", "donations:write"] });
  server.use(
    http.get(detail, () => HttpResponse.json(current)),
    http.post(detail + "/reject", async ({ request }) => {
      note = await request.json();
      current = { ...portal, status: "rejected", decisionNote: "Blurry photo" };
      return HttpResponse.json(current);
    }),
  );
  await screen.findByText(/need permission/);
  expect(screen.queryByText("Accept")).toBeNull();
  await user.click(button("Reject"));
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("deleted after 90 days");
  expect(dialog).toHaveTextContent("Not accepted");
  await user.type(screen.getByLabelText(/^Note for staff/), "Blurry photo");
  await user.click(within(dialog).getByText("Reject"));
  await screen.findByText("Rejected");
  expect(note).toEqual({ note: "Blurry photo" });
  expect(screen.getByText("Blurry photo")).toBeVisible();
});

it.each([true, false])(
  "resolves an email match and preserves the exact choice through a duplicate warning (same person %s)",
  async (same) => {
    const bodies: unknown[] = [];
    let current: DonationSubmission = { ...initial, matches: [{ ...match, by: "email" }] };
    const user = record(current);
    server.use(
      http.get(detail, () => HttpResponse.json(current)),
      http.post(detail + "/accept", async ({ request }) => {
        bodies.push(await request.json());
        if (bodies.length === 1) return problem("possible-duplicate", "Check donation 48.");
        current = accepted;
        return HttpResponse.json(current);
      }),
    );
    await screen.findByText("Accept");
    expect(button("Accept")).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: same ? "Same person" : /Someone else/ }));
    await user.click(button("Accept"));
    await user.click(await screen.findByText("Save anyway"));
    const body = same ? { donorId: match.donorId } : { withoutEmail: true };
    expect(bodies).toEqual([{ ...body, warnIfDuplicate: true }, body]);
    expect(await screen.findByText(/Open donation/)).toHaveAttribute("href", "/donations/gift");
    expect(screen.queryByText("Accept")).toBeNull();
  },
);

it("reloads changed phone matches, requires a choice and explains a later conflict", async () => {
  const other = {
    ...match,
    donorCode: "DN-000002",
    donorId: "10000000-0000-4000-8000-000000000002",
  };
  const user = record(initial);
  let current = initial;
  const bodies: unknown[] = [];
  server.use(
    http.get(detail, () => HttpResponse.json(current)),
    http.post(detail + "/accept", async ({ request }) => {
      bodies.push(await request.json());
      if (bodies.length === 1) {
        current = { ...initial, matches: [match, other] };
        return problem("donor-choice-needed", "Please choose one.");
      }
      current = accepted;
      return problem("conflict", "A colleague decided this.");
    }),
  );
  await user.click(await screen.findByText("Accept"));
  expect(await screen.findByText("Please choose one.")).toBeVisible();
  await user.click(await screen.findByRole("radio", { name: /Choose DN-000002/ }));
  await user.click(button("Accept"));
  await screen.findByText("A colleague decided this.");
  await screen.findByText(/Open donation/);
  expect(bodies).toEqual([
    { warnIfDuplicate: true },
    { donorId: other.donorId, warnIfDuplicate: true },
  ]);
});

it("keeps the submission available after a validation refusal", async () => {
  server.use(
    http.post(detail + "/accept", () =>
      HttpResponse.json(
        {
          title: "Invalid",
          status: 422,
          errors: [{ path: "payment.method", message: "That method was switched off." }],
        },
        { status: 422 },
      ),
    ),
  );
  const user = record(initial);
  await user.click(await screen.findByText("Accept"));
  expect(await screen.findByText("That method was switched off.")).toBeVisible();
  await waitFor(() => expect(button("Accept")).toBeEnabled());
});
