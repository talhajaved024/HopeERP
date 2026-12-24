import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { MeResponse, ProjectMessageDetail, ProjectWhatsapp, ProjectWhatsappDonor } from "@hope/shared";
import { SessionProvider } from "@/components/shell/session-context";
import { renderWithQuery } from "@/test/render";
import { chooseOption } from "@/test/controls";
import { WhatsappCard } from "./whatsapp-card";

const base = "https://portal.test/bff";
const project = base + "/projects/p";
const windowUrl = project + "/whatsapp";
const history = windowUrl + "/messages";
const detail = base + "/project-messages/m";
const at = "2026-12-24T04:00:00Z";
const photo = crypto.randomUUID();
const video = crypto.randomUUID();
const ada = crypto.randomUUID();
const bo = crypto.randomUUID();
const session: MeResponse = {
  user: {
    id: "u",
    fullName: "Operator",
    email: "test@example.org",
    role: "viewer",
    roleLabel: "Viewer",
    avatarUrl: null,
    mfa: true,
  },
  permissions: ["projects:message"],
  dataScope: "all",
};
const person: ProjectWhatsappDonor = {
  donorId: ada,
  donorCode: "DN-001",
  fullName: "Ada",
  phone: "+92 300 ••• 4567",
  blocker: null,
  receivedMediaIds: [],
  receivedReport: false,
  lastSentAt: null,
};
const options: ProjectWhatsapp = {
  configured: true,
  report: { reportNo: "R-5", ready: true },
  otherDonors: 3,
  donors: [
    person,
    {
      ...person,
      donorId: bo,
      donorCode: "DN-002",
      fullName: "Bo",
      phone: "+92 300 ••• 2222",
      receivedMediaIds: [photo],
      receivedReport: true,
    },
    {
      ...person,
      donorId: crypto.randomUUID(),
      donorCode: "DN-003",
      fullName: "Cy",
      phone: null,
      blocker: "no-phone",
    },
    { ...person, donorId: crypto.randomUUID(), donorCode: "DN-004", fullName: "Di", blocker: "same-number" },
  ],
  numbers: [
    { id: "one", name: "One", ready: true, isDefault: true, peopleRemaining: 12, resetAt: null },
    { id: "two", name: "Two", ready: true, isDefault: false, peopleRemaining: 1, resetAt: null },
  ],
  suggested: { media: "Hello {name}", report: "Your report, {name}." },
};
const image = { id: photo, stage: "before", caption: "Site", urls: { thumb: "/thumb" } };
const clip = {
  id: video,
  stage: "during",
  caption: "Building",
  posterUrl: "/poster",
  bytes: 15_000_000,
  fitsWhatsapp: true,
};
const message: ProjectMessageDetail = {
  id: "m",
  projectId: "p",
  kind: "media",
  text: "Good day {name}",
  from: "two",
  reportNo: null,
  createdByName: "Pat",
  createdAt: at,
  active: false,
  canCancel: false,
  files: [
    { mediaId: video, kind: "video", stage: "during", thumbUrl: null },
    { mediaId: photo, kind: "image", stage: "before", thumbUrl: null },
  ],
  counts: { waiting: 0, sending: 0, sent: 1, failed: 0, partial: 0, unconfirmed: 0, cancelled: 0 },
  recipients: [
    {
      donorId: ada,
      donorCode: "DN-001",
      fullName: "Ada",
      status: "sent",
      detail: null,
      nextAttemptAt: null,
      updatedAt: at,
    },
  ],
};
const server = setupServer(
  http.get(windowUrl, () => HttpResponse.json(options)),
  http.get(history, () => HttpResponse.json({ data: [] })),
  http.get(detail, () => HttpResponse.json(message)),
  http.get(project + "/images", () => HttpResponse.json({ data: [image] })),
  http.get(project + "/videos", () => HttpResponse.json({ data: [clip] })),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function show(auth = session) {
  renderWithQuery(
    <SessionProvider session={auth}>
      <WhatsappCard projectId="p" />
    </SessionProvider>,
  );
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const check = (name: RegExp) => screen.getByRole("checkbox", { name });
async function open(user: ReturnType<typeof show>, report = false) {
  await user.click(
    await screen.findByRole("button", { name: report ? "Send completion report" : "Send photos and videos" }),
  );
  await screen.findByRole("combobox", { name: "Send from" });
}
async function review(user: ReturnType<typeof show>) {
  await waitFor(() => expect(button("Review send")).toBeEnabled());
  await user.click(button("Review send"));
  return within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Send" });
}
function earlier(row: ProjectMessageDetail) {
  server.use(
    http.get(history, () => HttpResponse.json({ data: [row] })),
    http.get(detail, () => HttpResponse.json(row)),
  );
}

it("does not load messaging without permission or in a read-only view", () => {
  const read = vi.fn();
  server.use(
    http.get(windowUrl, () => {
      read();
      return HttpResponse.json(options);
    }),
  );
  show({ ...session, permissions: ["projects:read"] });
  show({ ...session, viewAs: { id: "v", canWrite: false, expiresAt: at } });
  expect(screen.queryByText("WhatsApp to donors")).toBeNull();
  expect(read).not.toHaveBeenCalled();
});

it("uses the scoped list, avoids duplicate recipients, preserves manual choices and previews the first file", async () => {
  const user = show();
  await open(user);
  expect(
    within(screen.getByRole("dialog")).getByText(
      "3 more donors were added by other staff. A manager can message them.",
    ),
  ).toBeVisible();
  await user.click(check(/Before photo/));
  expect(check(/Ada/)).toBeChecked();
  expect(check(/Bo DN/)).not.toBeChecked();
  expect(check(/Already has 1 of these/)).not.toBeChecked();
  expect(check(/No usable phone/)).toBeDisabled();
  expect(check(/same number/)).toBeDisabled();
  expect(check(/Ada/)).toHaveAccessibleName(/••• 4567/);
  expect(screen.getByRole("region", { name: "Message preview" })).toHaveTextContent("Hello Ada Before: Site");
  await user.click(check(/Ada/));
  await user.click(check(/During video/));
  expect(check(/Ada/)).not.toBeChecked();
  expect(check(/Bo DN/)).toBeChecked();
  await user.type(screen.getByRole("searchbox"), "DN-002");
  expect(screen.queryByRole("checkbox", { name: /Ada/ })).toBeNull();
  await user.click(button("Clear search"));
  await user.click(check(/Select all/));
  expect(check(/Ada/)).toBeChecked();
  expect(check(/same number/)).not.toBeChecked();
  expect(screen.getByText("Donors · 2 donors selected")).toBeVisible();
});

it("confirms the sender and limit, double clicks once and reuses the key after 503, then opens with a fresh key", async () => {
  const sent = vi.fn();
  server.use(
    http.post(windowUrl, async ({ request }) => {
      sent(request.headers.get("Idempotency-Key"), await request.json());
      if (sent.mock.calls.length === 1)
        return HttpResponse.json({ title: "Unavailable", type: "whatsapp-not-connected" }, { status: 503 });
      return HttpResponse.json(message, { status: 201 });
    }),
    http.get(history, () => HttpResponse.json({ data: sent.mock.calls.length > 1 ? [message] : [] })),
  );
  const user = show();
  await open(user);
  await user.click(check(/During video/));
  await user.click(check(/Before photo/));
  await chooseOption(user, screen.getByRole("combobox", { name: "Send from" }), "two");
  const confirm = await review(user);
  expect(screen.getByRole("alertdialog")).toHaveAccessibleName(
    "Send 2 photos and videos to 2 donors from Two?",
  );
  expect(screen.getByRole("alertdialog")).toHaveTextContent("This number can reach 1 more person today.");
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await screen.findByText(/Couldn’t read the WhatsApp numbers/);
  expect(sent).toHaveBeenCalledTimes(1);
  expect(sent.mock.calls[0]?.[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(sent.mock.calls[0]?.[1]).toEqual({
    kind: "media",
    mediaIds: [video, photo],
    donorIds: [ada, bo],
    from: "two",
    text: options.suggested.media,
  });
  await user.click(await review(user));
  await screen.findByText("Sent");
  expect(sent.mock.calls[1]).toEqual(sent.mock.calls[0]);
  await open(user);
  await user.click(check(/During video/));
  await user.click(await review(user));
  await waitFor(() => expect(sent).toHaveBeenCalledTimes(3));
  expect(sent.mock.calls[2]?.[0]).not.toBe(sent.mock.calls[0]?.[0]);
});

it("keeps a lost response tied to the exact report request, without selecting a donor who has the report", async () => {
  const sent = vi.fn();
  server.use(
    http.post(windowUrl, async ({ request }) => {
      sent(request.headers.get("Idempotency-Key"), await request.json());
      return sent.mock.calls.length === 1
        ? HttpResponse.error()
        : HttpResponse.json({ ...message, kind: "report" });
    }),
  );
  const user = show();
  await open(user, true);
  expect(screen.getByText(/without other donors' names/)).toBeVisible();
  expect(check(/Already has the report/)).not.toBeChecked();
  expect(screen.getByText("Your report, Ada.")).toBeVisible();
  await user.click(await review(user));
  await screen.findByText(/couldn’t confirm the send/);
  expect(sent).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("Message")).toBeDisabled();
  await user.click(button("Try same request"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(sent.mock.calls[0]?.[1]).toEqual({
    kind: "report",
    donorIds: [ada],
    from: "one",
    text: options.suggested.report,
  });
  expect(sent.mock.calls[1]).toEqual(sent.mock.calls[0]);
});

it("prevents an eleventh file, large videos and too many bytes together", async () => {
  const photos = Array.from({ length: 11 }, (_, i) => ({
    ...image,
    id: crypto.randomUUID(),
    caption: "Item " + i,
  }));
  const clips = ["A", "B", "C", "D"].map((c) => ({
    ...clip,
    id: crypto.randomUUID(),
    caption: c,
    fitsWhatsapp: c !== "D",
  }));
  server.use(
    http.get(project + "/images", () => HttpResponse.json({ data: photos })),
    http.get(project + "/videos", () => HttpResponse.json({ data: clips })),
  );
  const user = show();
  await open(user);
  expect(check(/video · D/)).toBeDisabled();
  expect(screen.getByText(/over 16 MB/)).toBeVisible();
  for (const item of screen.getAllByRole("checkbox", { name: /Item / }).slice(0, 10)) await user.click(item);
  expect(check(/Item 10$/)).toBeDisabled();
  expect(screen.getByText(/File limit reached/)).toBeVisible();
  await user.click(button("Clear selection"));
  for (const item of screen.getAllByRole("checkbox", { name: /video · [ABC]/ })) await user.click(item);
  expect(screen.getByText(/36 MB limit/)).toBeVisible();
  expect(button("Review send")).toBeDisabled();
});

it("shows validation errors at the affected controls and reloads the lists without changing the key", async () => {
  const calls = vi.fn();
  let loads = 0;
  server.use(
    http.get(windowUrl, () => {
      loads++;
      return HttpResponse.json(options);
    }),
    http.post(windowUrl, ({ request }) => {
      calls(request.headers.get("Idempotency-Key"));
      return HttpResponse.json(
        {
          type: "validation-failed",
          title: "Check choices",
          errors: [
            { path: "mediaIds", message: "File removed" },
            { path: "body.donorIds", message: "Check these donors" },
            { path: "from", message: "Choose another sender" },
          ],
        },
        { status: 422 },
      );
    }),
  );
  const user = show();
  await open(user);
  await user.click(check(/Before photo/));
  const before = loads;
  await user.click(await review(user));
  expect(await screen.findByText("File removed")).toBeVisible();
  expect(screen.getByText("Check these donors")).toBeVisible();
  expect(screen.getByRole("combobox", { name: "Send from" })).toHaveAccessibleDescription(
    "Choose another sender",
  );
  await waitFor(() => expect(loads).toBeGreaterThan(before));
  await user.click(await review(user));
  await waitFor(() => expect(calls).toHaveBeenCalledTimes(2));
  expect(calls.mock.calls[0]).toEqual(calls.mock.calls[1]);
});

it("shows report readiness after a conflict and disables Send until the PDF is ready", async () => {
  let ready = true;
  server.use(
    http.get(windowUrl, () => HttpResponse.json({ ...options, report: { reportNo: "R-5", ready } })),
    http.post(windowUrl, () => {
      ready = false;
      return HttpResponse.json(
        { title: "Conflict", detail: "The report PDF is still being generated" },
        { status: 409 },
      );
    }),
  );
  const user = show();
  await open(user, true);
  await user.click(await review(user));
  await screen.findByText("The report PDF is still being generated");
  await screen.findByText(/PDF isn’t ready/);
  expect(button("Review send")).toBeDisabled();
  await user.click(button("Cancel"));
  expect(button("Send completion report")).toBeDisabled();
});

it("confirms stopping waiting donors, refreshes counts and shows why they wait", async () => {
  const waiting: ProjectMessageDetail = {
    ...message,
    active: true,
    canCancel: true,
    counts: { ...message.counts, sent: 0, waiting: 1 },
    recipients: [
      {
        ...message.recipients[0]!,
        status: "waiting",
        nextAttemptAt: at,
        detail: "Waiting for the daily limit.",
      },
    ],
  };
  const cancelled: ProjectMessageDetail = {
    ...message,
    counts: { ...message.counts, sent: 0, cancelled: 1 },
    recipients: [{ ...message.recipients[0]!, status: "cancelled" }],
  };
  let current = waiting;
  server.use(
    http.get(history, () => HttpResponse.json({ data: [current] })),
    http.get(detail, () => HttpResponse.json(current)),
    http.post(detail + "/cancel", () => {
      current = cancelled;
      return HttpResponse.json(current);
    }),
  );
  const user = show();
  await user.click(await screen.findByRole("button", { name: /1 waiting/ }));
  await screen.findByText("Waiting for the daily limit.");
  expect(screen.getByText(/Next attempt/)).toBeVisible();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  await user.click(button("Stop the rest"));
  expect(current).toBe(waiting);
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Stop the rest" }));
  await screen.findByText("Cancelled");
  await screen.findByText("1 cancelled");
  expect(screen.queryByRole("button", { name: "Stop the rest" })).toBeNull();
});

it("only offers failed donors a deliberate new send with the original file order", async () => {
  const row = message.recipients[0]!;
  earlier({
    ...message,
    counts: { ...message.counts, sent: 0, failed: 1, unconfirmed: 1, partial: 1 },
    recipients: [
      { ...row, status: "partial" },
      { ...row, donorId: bo, fullName: "Bo", donorCode: "DN-002", status: "failed" },
      { ...row, donorId: "other", fullName: "Jo", donorCode: "DN-004", status: "unconfirmed" },
    ],
  });
  const sent = vi.fn();
  server.use(
    http.post(windowUrl, async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json(message, { status: 201 });
    }),
  );
  const user = show();
  await user.click(await screen.findByRole("button", { name: /From Two/ }));
  await user.click(await screen.findByRole("button", { name: "Send again to these 1" }));
  expect(screen.getAllByText(/Ask the donor what arrived/)).toHaveLength(2);
  await screen.findByRole("checkbox", { name: /Bo DN/ });
  expect(check(/Bo DN/)).toBeChecked();
  expect(check(/Ada/)).not.toBeChecked();
  expect(sent).not.toHaveBeenCalled();
  await user.click(await review(user));
  await waitFor(() =>
    expect(sent).toHaveBeenCalledExactlyOnceWith({
      kind: "media",
      mediaIds: [video, photo],
      donorIds: [bo],
      from: "two",
      text: message.text,
    }),
  );
});

it("leaves a failed donor unchecked if a later report has already reached them", async () => {
  earlier({
    ...message,
    kind: "report",
    reportNo: "R-5",
    files: [],
    counts: { ...message.counts, sent: 0, failed: 1 },
    recipients: [
      { ...message.recipients[0]!, donorId: bo, fullName: "Bo", donorCode: "DN-002", status: "failed" },
    ],
  });
  const user = show();
  await user.click(await screen.findByRole("button", { name: /From Two/ }));
  await user.click(await screen.findByRole("button", { name: "Send again to these 1" }));
  expect(await screen.findByRole("checkbox", { name: /Bo DN.*Already has the report/ })).not.toBeChecked();
  expect(check(/Ada/)).not.toBeChecked();
  expect(button("Review send")).toBeDisabled();
});

it.each(["partial", "unconfirmed"] as const)("does not offer Send again for %s", async (status) => {
  earlier({
    ...message,
    counts: { ...message.counts, sent: 0, [status]: 1 },
    recipients: [{ ...message.recipients[0]!, status }],
  });
  const user = show();
  await user.click(await screen.findByRole("button", { name: /From Two/ }));
  await screen.findByText(/Ask the donor what arrived/);
  expect(screen.queryByRole("button", { name: /Send again/ })).toBeNull();
});

it.each([
  { change: { configured: false, numbers: null }, reason: /WhatsApp isn't set up/ },
  { change: { donors: [], otherDonors: 0 }, reason: /No donors available/ },
  { change: { donors: [options.donors[2]!] }, reason: /No donor has a usable/ },
])("explains $reason and hides an absent report", async ({ change, reason }) => {
  server.use(http.get(windowUrl, () => HttpResponse.json({ ...options, ...change, report: null })));
  show();
  await screen.findByText(reason);
  expect(screen.queryByRole("button", { name: "Send completion report" })).toBeNull();
});

it("cannot send when the list of numbers cannot be read", async () => {
  server.use(http.get(windowUrl, () => HttpResponse.json({ ...options, numbers: null })));
  const user = show();
  await user.click(await screen.findByRole("button", { name: "Send completion report" }));
  await screen.findByText(/can't read the club's WhatsApp numbers/);
  expect(button("Review send")).toBeDisabled();
});

it("refreshes the choices after a donor is removed and cannot submit a stale selection", async () => {
  let removed = false;
  server.use(
    http.get(windowUrl, () =>
      HttpResponse.json(removed ? { ...options, donors: options.donors.slice(1) } : options),
    ),
    http.post(windowUrl, () => {
      removed = true;
      return HttpResponse.json(
        { title: "Invalid", errors: [{ path: "donorIds", message: "Donor no longer available" }] },
        { status: 422 },
      );
    }),
  );
  const user = show();
  await open(user, true);
  await user.click(await review(user));
  await screen.findByText("Donor no longer available");
  const remove = await screen.findByRole("button", { name: "Remove unavailable donors" });
  expect(button("Review send")).toBeDisabled();
  await user.click(remove);
  expect(screen.queryByRole("checkbox", { name: /Ada/ })).toBeNull();
  expect(button("Review send")).toBeDisabled();
});
