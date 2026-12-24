import { chooseOption } from "@/test/controls";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { Receipt, ReceiptWhatsappPreview, ReceiptWhatsappSend } from "@hope/shared";
import { SessionProvider } from "@/components/shell/session-context";
import { toast } from "@/components/ui/toaster";
import { renderWithQuery } from "@/test/render";
import { ReceiptWhatsappDialog } from "./receipt-whatsapp-dialog";
import { useIssueReceipt } from "../hooks/use-receipts";
import { ReceiptsView } from "./receipts-view";

const { push, ready } = vi.hoisted(() => ({ push: vi.fn(), ready: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/ui/toaster", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    promise: async (job: Promise<unknown>, options: { success: () => unknown }) => {
      await job;
      ready(options.success());
    },
  },
}));
const at = "2026-12-16T10:00:00Z";
const row: Receipt = {
  id: "986c1002-78fa-4a25-a01d-68945061b937",
  receiptNo: "RCPT-2026-000184",
  donationId: "payment",
  donorId: "donor",
  donorName: "Sara Ahmed",
  donorCode: "DN-001",
  donorEmail: null,
  donorHasEmail: true,
  donorHasPhone: true,
  whatsappSentAt: null,
  whatsappFrom: null,
  issuedOn: "2026-12-16",
  amount: "125.00",
  currency: "PKR",
  status: "issued",
  voidedReason: null,
  pdfReady: true,
  createdAt: at,
};
const preview: ReceiptWhatsappPreview = {
  to: "+92 300 ••• 4567",
  masked: true,
  caption: "Thank you",
  fileName: row.receiptNo + ".pdf",
  lastSentAt: null,
  blocker: null,
  numbers: [
    { id: "Hope_club_ads", name: "Hope club ads", isDefault: true, ready: true, peopleRemaining: 88, resetAt: at },
    { id: "HOPE_OPERATIONS", name: "HOPE OPERATIONS", isDefault: false, ready: true, peopleRemaining: 150, resetAt: null },
  ],
  service: null,
};
const base = "https://portal.test/bff/receipts";
const endpoint = base + "/" + row.id + "/whatsapp";
const success = () => HttpResponse.json({ receiptId: row.id, to: preview.to, sentAt: at });
const server = setupServer(http.get(endpoint, () => HttpResponse.json(preview)));
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
});
afterAll(() => server.close());
function issue(slug: string, status: number, wait = 0) {
  return HttpResponse.json(
    {
      type: slug,
      status,
      title: "Send failed",
      detail: "Detail for " + slug,
      errors: slug === "validation-failed" ? [{ path: "caption", message: "Change this message" }] : undefined,
    },
    { status, headers: wait ? { "retry-after": String(wait) } : {} },
  );
}
function show(data?: Partial<ReceiptWhatsappPreview>) {
  if (data) server.use(http.get(endpoint, () => HttpResponse.json({ ...preview, ...data })));
  const close = vi.fn();
  const view = renderWithQuery(<ReceiptWhatsappDialog receiptId={row.id} receipt={row} onClose={close} />);
  return { user: userEvent.setup({ delay: null }), close, ...view };
}
const button = (name = "Send on WhatsApp") => screen.getByRole("button", { name });
const message = () => screen.findByRole("textbox", { name: "Message" });
const sender = () => screen.getByRole("combobox", { name: "Send from" });
const [main, second] = preview.numbers!;
it("shows the masked recipient, attachment, sender and previous send, and edits a multiline caption", async () => {
  const { user } = show({ lastSentAt: at });
  expect(screen.getByRole("status", { name: /Loading WhatsApp/ })).toBeVisible();
  const field = await message();
  expect(field).toHaveFocus();
  expect(screen.getByText(/Sara Ahmed.*DN-001/)).toBeVisible();
  expect(screen.getByText(preview.to!)).toBeVisible();
  expect(screen.getByText(/Only part of the number/)).toBeVisible();
  expect(screen.getByText(preview.fileName)).toBeVisible();
  expect(sender()).toHaveTextContent("Hope club ads · 88 left today");
  expect(screen.queryByText(/didn't add this donor/)).toBeNull();
  expect(screen.getByText(/Sending again sends another message/)).toBeVisible();
  expect(field).toHaveValue(preview.caption);
  expect(field).toHaveAttribute("maxlength", "1024");
  await user.clear(field);
  await user.type(field, "A{Enter}B");
  expect(field).toHaveValue("A\nB");
  expect(screen.getByText("3 / 1024")).toBeVisible();
  await user.click(button("Use the suggested message"));
  expect(field).toHaveValue(preview.caption);
});
it("offers a retry when loading the preview fails", async () => {
  server.use(http.get(endpoint, () => issue("network", 503), { once: true }));
  const { user } = show();
  await user.click(await screen.findByRole("button", { name: "Try again" }));
  await message();
  expect(button()).toBeEnabled();
});
it("does not mask or rewrite a full number", async () => {
  show({ masked: false, to: "+92 300 1234567" });
  await message();
  expect(screen.getByText("+92 300 1234567")).toBeVisible();
  expect(screen.queryByText(/Only part|WhatsApp connected|offline/)).toBeNull();
  expect(button()).toBeEnabled();
});
it.each([
  ["no-phone", /no WhatsApp number on file/],
  ["voided", /has been voided/],
  ["pdf-pending", /still being generated/],
  ["not-configured", /isn't set up yet/],
] as const)("blocks %s", async (blocker, notice) => {
  show({ blocker, numbers: null, to: blocker === "no-phone" ? null : preview.to });
  await message();
  expect(screen.queryByText(/can't read the club/)).toBeNull();
  expect(screen.getByText(notice)).toBeVisible();
  expect(button()).toBeDisabled();
  if (blocker === "no-phone")
    expect(screen.getByRole("link", { name: "Open donor" })).toHaveAttribute("href", "/donors/donor");
});
it("uses the first connected number when the default is offline, warning without blocking at zero", async () => {
  const { user } = show({ numbers: [{ ...main!, ready: false }, { ...second!, peopleRemaining: 0, resetAt: at }] });
  await message();
  await user.click(sender());
  expect(screen.getByRole("option", { name: /Hope club ads · not connected/ })).toHaveAttribute("aria-disabled", "true");
  await user.keyboard("{Escape}");
  expect(sender()).toHaveTextContent("HOPE OPERATIONS · 0 left today");
  expect(screen.getByText(/last 24 hours/)).toHaveTextContent(/limit resets at/);
  expect(button()).toBeEnabled();
});
it("prefers a ready default even if another number comes first", async () => {
  show({ numbers: [second!, main!] });
  await message();
  expect(sender()).toHaveValue(main!.id);
});
it("blocks sending when no number is connected", async () => {
  show({ numbers: [{ ...main!, ready: false }] });
  await message();
  expect(sender()).toBeDisabled();
  expect(button()).toBeDisabled();
  expect(button("Try again")).toBeEnabled();
});
it("does not guess a sender when numbers are unavailable and retries without losing the caption", async () => {
  server.use(http.get(endpoint, () => HttpResponse.json({ ...preview, numbers: null }), { once: true }));
  const { user } = show();
  fireEvent.change(await message(), { target: { value: "Draft" } });
  expect(screen.getByText("We can't read the club's WhatsApp numbers right now.")).toBeVisible();
  expect(button()).toBeDisabled();
  await user.click(button("Try again"));
  await waitFor(() => expect(sender()).toHaveValue(main!.id));
  expect(await message()).toHaveValue("Draft");
  expect(button()).toBeEnabled();
});
it("shows a rejected sender on the field, reloads numbers and requires a valid selection", async () => {
  let calls = 0;
  server.use(
    http.get(endpoint, () => HttpResponse.json({ ...preview, numbers: ++calls === 1 ? preview.numbers : [second] })),
    http.post(endpoint, () => HttpResponse.json({
      title: "Invalid sender", type: "validation-failed", status: 422, errors: [{ path: "from", message: "Choose another number" }],
    }, { status: 422 })),
  );
  const { user } = show();
  await message();
  await user.click(button());
  expect(await screen.findByText("Choose another number")).toBeVisible();
  expect(sender()).toHaveAttribute("aria-invalid", "true");
  await waitFor(() => expect(sender()).toHaveValue(""));
  expect(button()).toBeDisabled();
  await chooseOption(user, sender(), second!.id);
  expect(screen.queryByText("Choose another number")).toBeNull();
  expect(button()).toBeEnabled();
});
it.each([
  ["whatsapp-timeout", 504, false],
  ["whatsapp-in-progress", 409, false],
  ["whatsapp-limit", 429, false],
  ["whatsapp-not-connected", 503, false],
  ["whatsapp-failed", 502, true],
  ["whatsapp-unconfirmed", 502, true],
  ["whatsapp-rejected", 422, false],
] as const)("handles %s and chooses the correct retry ID", async (slug, status, renew) => {
  const sent: ReceiptWhatsappSend[] = [];
  server.use(
    http.post(endpoint, async ({ request }) => {
      sent.push((await request.json()) as ReceiptWhatsappSend);
      return sent.length === 1 ? issue(slug, status) : success();
    }),
  );
  const { user, close } = show();
  fireEvent.change(await message(), { target: { value: "  edited  " } });
  await user.click(button());
  expect(await screen.findByText("Detail for " + slug)).toBeVisible();
  expect(await message()).toHaveValue("  edited  ");
  if (["whatsapp-timeout", "whatsapp-in-progress", "whatsapp-unconfirmed"].includes(slug)) {
    expect(sender()).toBeDisabled();
  }
  if (slug === "whatsapp-unconfirmed") {
    expect(screen.getByText(/may have arrived/)).toBeVisible();
    await user.click(button("Send again anyway"));
    expect(sender()).toBeEnabled();
    expect(sent).toHaveLength(1);
    await chooseOption(user, sender(), second!.id);
    await user.click(button());
  } else {
    await user.click(button("Try again"));
  }
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(sent).toHaveLength(2);
  expect(sent[0]).toEqual({ from: main!.id, caption: "edited", sendId: expect.stringMatching(/^[\da-f-]{36}$/) });
  expect(sent[1]?.from).toBe(slug === "whatsapp-unconfirmed" ? second!.id : main!.id);
  expect(sent[1]?.sendId !== sent[0]?.sendId).toBe(renew);
  expect(toast.success).toHaveBeenCalledWith(row.receiptNo + " sent on WhatsApp to " + preview.to);
});
it.each([
  ["whatsapp-failed", 502],
  ["whatsapp-limit", 429],
  ["whatsapp-not-connected", 503],
  ["whatsapp-rejected", 422],
] as const)("starts a new send when changing numbers after %s", async (slug, status) => {
  const sent: ReceiptWhatsappSend[] = [];
  const limited = status === 429 || status === 503;
  server.use(http.post(endpoint, async ({ request }) => {
    sent.push(await request.json() as ReceiptWhatsappSend);
    return sent.length === 1 ? issue(slug, status, limited ? 120 : 0) : success();
  }));
  const { user, close } = show();
  await message();
  await user.click(button());
  await screen.findByText("Detail for " + slug);
  expect(sender()).toBeEnabled();
  await chooseOption(user, sender(), second!.id);
  expect(button()).toBeEnabled();
  if (limited) {
    await chooseOption(user, sender(), main!.id);
    expect(button()).toBeDisabled();
    expect(screen.getByText("Try again in 2 minutes.")).toBeVisible();
    await chooseOption(user, sender(), second!.id);
  }
  await user.click(button());
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(sent.map((body) => body.from)).toEqual([main!.id, second!.id]);
  expect(sent[1]?.sendId).not.toBe(sent[0]?.sendId);
});
it("pins the selected second sender through a timeout and uses the same request on retry", async () => {
  const sent: ReceiptWhatsappSend[] = [];
  server.use(http.post(endpoint, async ({ request }) => {
    sent.push(await request.json() as ReceiptWhatsappSend);
    return sent.length === 1 ? issue("whatsapp-timeout", 504) : success();
  }));
  const { user, close } = show();
  await message();
  await chooseOption(user, sender(), second!.id);
  await user.click(button());
  await screen.findByText("Detail for whatsapp-timeout");
  expect(sender()).toBeDisabled();
  await user.click(button("Try again"));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(sent[0]?.from).toBe(second!.id);
  expect(sent[1]).toEqual(sent[0]);
});
it("sends only the PDF with an empty message and uses a fresh ID on reopening after success", async () => {
  const sent: ReceiptWhatsappSend[] = [];
  server.use(
    http.post(endpoint, async ({ request }) => {
      sent.push((await request.json()) as ReceiptWhatsappSend);
      return success();
    }),
  );
  for (let i = 0; i < 2; i++) {
    const { user, close, unmount } = show();
    await user.clear(await message());
    await user.click(button());
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    unmount();
  }
  expect(sent.map((s) => s.caption)).toEqual(["", ""]);
  expect(sent[0]?.sendId).not.toEqual(sent[1]?.sendId);
});
it.each([
  ["whatsapp-not-connected", 503],
  ["whatsapp-limit", 429],
  ["whatsapp-in-progress", 409],
] as const)("respects Retry-After for %s", async (slug, status) => {
  server.use(http.post(endpoint, () => issue(slug, status, 120)));
  const { user } = show();
  await message();
  await user.click(button());
  expect(await screen.findByText("Try again in 2 minutes.")).toBeVisible();
  expect(button("Try again")).toBeDisabled();
});
it.each([
  ["whatsapp-no-phone", 422],
  ["whatsapp-not-configured", 503],
  ["not-found", 404],
] as const)("prevents a repeat after %s", async (slug, status) => {
  server.use(http.post(endpoint, () => issue(slug, status)));
  const { user } = show();
  await message();
  await user.click(button());
  expect(await screen.findByText("Detail for " + slug, { exact: false })).toBeVisible();
  expect(screen.getByRole("button", { name: /Send on WhatsApp|Try again/ })).toBeDisabled();
});
it("maps validation to Message", async () => {
  server.use(http.post(endpoint, () => issue("validation-failed", 422)));
  const { user } = show();
  const field = await message();
  await user.click(button());
  expect(await screen.findByText("Change this message")).toBeVisible();
  expect(field).toHaveAttribute("aria-invalid", "true");
});
it("refreshes on conflict and preserves the draft", async () => {
  let voided = false;
  server.use(
    http.get(endpoint, () => HttpResponse.json({ ...preview, blocker: voided ? "voided" : null })),
    http.post(endpoint, () => {
      voided = true;
      return issue("conflict", 409);
    }),
  );
  const { user } = show();
  fireEvent.change(await message(), { target: { value: "Keep this" } });
  await user.click(button());
  expect(await screen.findByText(/has been voided/)).toBeVisible();
  expect(screen.getByText("Detail for conflict")).toBeVisible();
  expect(await message()).toHaveValue("Keep this");
  expect(button()).toBeDisabled();
});
async function menu(overrides: Partial<Receipt> = {}, access: "issue" | "readOnly" | "none" = "issue") {
  server.use(http.get(base, () => HttpResponse.json({ data: [{ ...row, ...overrides }], nextCursor: null })));
  const user = userEvent.setup({ delay: null });
  renderWithQuery(
    <SessionProvider
      session={{
        user: {
          id: "u",
          fullName: "Staff",
          email: "user@example.org",
          role: "finance",
          roleLabel: "Finance",
          mfa: true,
          avatarUrl: null,
        },
        permissions: access === "none" ? [] : ["receipts:issue"],
        dataScope: "own",
        ...(access === "readOnly" ? { viewAs: { id: "v", canWrite: false, expiresAt: at } } : {}),
      }}
    >
      <NuqsTestingAdapter hasMemory>
        <ReceiptsView />
      </NuqsTestingAdapter>
    </SessionProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "Actions for " + row.receiptNo }));
  await screen.findByRole("menu");
  return user;
}
it.each(["none", "readOnly"] as const)("hides sending for %s", async (access) => {
  await menu({}, access);
  expect(screen.queryByRole("menuitem", { name: /WhatsApp/ })).toBeNull();
});
it.each([
  [{ status: "voided" }, /voided/],
  [{ pdfReady: false }, /generated/],
  [{ donorHasPhone: false }, /No phone/],
] as const)("explains disabled menu item for %j", async (overrides, notice) => {
  await menu(overrides);
  const item = screen.getByRole("menuitem", { name: /WhatsApp/ });
  expect(item).toHaveAttribute("aria-disabled", "true");
  expect(item).toHaveTextContent(notice);
});
it("opens from the menu after email and shows an earlier send", async () => {
  const user = await menu({ whatsappSentAt: at });
  const items = screen.getAllByRole("menuitem");
  const action = screen.getByRole("menuitem", { name: "Send on WhatsApp again" });
  expect(items[items.indexOf(screen.getByRole("menuitem", { name: "Email to donor" })) + 1]).toBe(action);
  await user.click(action);
  await message();
  expect(screen.getByText(/Sent on WhatsApp ·/)).toBeInTheDocument();
});

it("finishes an in-flight send after the window is closed", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  server.use(
    http.post(endpoint, async () => {
      await pending;
      return success();
    }),
  );
  const { user, unmount } = show();
  const field = await message();
  await user.click(button());
  expect(await screen.findByText("Sending…")).toBeVisible();
  expect(field).toBeDisabled();
  unmount();
  finish();
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(row.receiptNo + " sent on WhatsApp to " + preview.to));
});

it("polls a pending PDF without replacing the typed caption", async () => {
  server.use(http.get(endpoint, () => HttpResponse.json({ ...preview, blocker: "pdf-pending" }), { once: true }));
  show();
  const field = await message();
  expect(button()).toBeDisabled();
  fireEvent.change(field, { target: { value: "My own draft" } });
  await waitFor(() => expect(button()).toBeEnabled(), { timeout: 4500 });
  expect(field).toHaveValue("My own draft");
});

it("adds the WhatsApp action to the completed PDF toast and opens the matching receipt", async () => {
  server.use(
    http.post(base, () =>
      HttpResponse.json({ receiptId: row.id, receiptNo: row.receiptNo, jobId: "job" }, { status: 202 }),
    ),
    http.get("https://portal.test/bff/jobs/job", () => HttpResponse.json({ state: "completed" })),
  );
  function Issue() {
    const issue = useIssueReceipt();
    return <button onClick={() => issue.mutate({ donationId: row.donationId, email: false })}>Issue</button>;
  }
  renderWithQuery(<Issue />);
  await userEvent.setup({ delay: null }).click(button("Issue"));
  await waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const result = ready.mock.calls[0]![0];
  expect(result.message).toContain(row.receiptNo);
  expect(result.action.label).toBe("Send on WhatsApp");
  result.action.onClick();
  expect(push).toHaveBeenCalledWith("/receipts?whatsapp=" + row.id);
});

it("refreshes the row after sending and leaves the email status alone", async () => {
  const user = await menu();
  await user.click(screen.getByRole("menuitem", { name: "Send on WhatsApp" }));
  await message();
  server.use(
    http.post(endpoint, success),
    http.get(base, () => HttpResponse.json({ data: [{ ...row, whatsappSentAt: at }], nextCursor: null })),
  );
  await user.click(button());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // The row is replaced when the list reloads, so look it up again on every try.
  await waitFor(() => expect(screen.getByText(/Sent on WhatsApp ·/)).toBeVisible());
  await user.click(button("Actions for " + row.receiptNo));
  expect(screen.getByRole("menuitem", { name: "Email to donor" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "Send on WhatsApp again" })).toBeVisible();
});
