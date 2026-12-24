import { chooseOption } from "@/test/controls";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { MeResponse, Vendor } from "@hope/shared";
import { NAV_ITEMS, QUICK_ACTIONS } from "@/components/shell/nav";
import { SessionProvider } from "@/components/shell/session-context";
import { renderWithQuery } from "@/test/render";
import { VendorsView } from "./vendors-view";
import { VendorDetailView } from "./vendor-detail-view";
import { VendorFormSheet } from "./vendor-form-sheet";
import { imageQueryOptions } from "../use-vendors";

vi.mock(import("@/features/projects/image-upload"), async (importOriginal) => ({
  ...(await importOriginal()),
  prepareImage: vi.fn(async () => new Blob(["prepared"], { type: "image/jpeg" })),
}));

const endpoint = "https://portal.test/bff/vendors";
const server = setupServer(http.get(endpoint + "/:id/portal-access", () => HttpResponse.json({ status: "none", code: null, account: null })));
const stamp = "2026-12-21T00:00:00.000Z";
const manager: MeResponse = {
  user: {
    id: "u",
    email: "staff@example.org",
    fullName: "Staff",
    role: "finance",
    roleLabel: "Finance",
    avatarUrl: null,
    mfa: true,
  },
  permissions: ["vendors:manage", "projects:read"],
  dataScope: "own",
};
const vendor: Vendor = {
  id: "10000000-0000-4000-8000-000000000001",
  vendorCode: "VN-000001",
  name: "Harbour Traders",
  phone: "0300 1234567",
  isActive: true,
  bankName: null,
  accountNumber: null,
  accountTitle: null,
  photo: null,
  cnicFront: null,
  cnicBack: null,
  missing: ["photo", "cnic_front", "cnic_back", "bank"],
  projects: [],
  projectCount: 0,
  createdAt: stamp,
  updatedAt: stamp,
};
const detail = endpoint + "/" + vendor.id;
const picture = { url: "/private/full", thumbUrl: "/private/thumb" };
const button = (name: string) => screen.getByRole("button", { name });
const file = () => new File(["source"], "photo.png", { type: "image/png" });
function show(ui: React.ReactElement, session = manager, searchParams = "") {
  const onUrlUpdate = vi.fn();
  const rendered = renderWithQuery(
    <SessionProvider session={session}>
      <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate} hasMemory>
        <>{ui}</>
      </NuqsTestingAdapter>
    </SessionProvider>,
  );
  return { ...rendered, onUrlUpdate, user: userEvent.setup() };
}
beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" });
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:preview"),
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
afterAll(() => server.close());

it("gates navigation, the quick action, both pages and every vendor request by permission", async () => {
  const item = NAV_ITEMS.findIndex((i) => i.href === "/media-review") + 1;
  expect(NAV_ITEMS[item]).toMatchObject({
    href: "/vendors",
    permission: "vendors:manage",
    shortcut: "v",
  });
  expect(QUICK_ACTIONS.find((i) => i.href === "/vendors?new=true")).toMatchObject({
    permission: "vendors:manage",
    label: "New vendor",
  });
  const request = vi.spyOn(globalThis, "fetch");
  const { container } = show(
    <>
      <VendorsView />
      <VendorDetailView id={vendor.id} />
      <VendorFormSheet open onOpenChange={vi.fn()} />
    </>,
    { ...manager, permissions: ["projects:read"] },
    "?new=true",
  );
  await act(async () => {});
  expect(container).toBeEmptyDOMElement();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it("shows a read-only vendor and its project in the current view, without write actions", async () => {
  const id = "10000000-0000-4000-8000-000000000008";
  server.use(
    http.get(endpoint, () => HttpResponse.json({ data: [vendor], nextCursor: null })),
    http.get(detail, () =>
      HttpResponse.json({
        ...vendor,
        projects: [{ id: "p", title: "Pump", projectCode: "HP-1", status: "planned" }],
        projectCount: 1,
      }),
    ),
  );
  show(
    <>
      <VendorsView />
      <VendorDetailView id={vendor.id} />
    </>,
    { ...manager, viewAs: { id, expiresAt: stamp, canWrite: false } },
    "?new=true",
  );
  expect(await screen.findByRole("link", { name: /Pump/ })).toHaveAttribute(
    "href",
    "/view-as/" + id + "/projects/p",
  );
  expect(await screen.findByRole("link", { name: vendor.name })).toHaveAttribute(
    "href",
    "/view-as/" + id + "/vendors/" + vendor.id,
  );
  await screen.findByText("Last sign-in · Never");
  expect(screen.queryByRole("button", { name: /Give a|Remove access|Add vendor|Edit|Switch/ })).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("shows a new code once, copies the message and asks before removing portal access", async () => {
  const access = detail + "/portal-access";
  const request = vi.fn();
  let live = false;
  server.use(
    http.get(detail, () => HttpResponse.json(vendor)),
    http.get(access, () => HttpResponse.json({
      status: live ? "code_issued" : "none", account: null,
      code: live ? { attemptsLeft: 5, createdByName: null, createdAt: stamp, expiresAt: stamp } : null,
    })),
    http.post(access + "/code", () => {
      live = true;
      return HttpResponse.json({ name: vendor.name, vendorCode: vendor.vendorCode, code: "ABCD-EFGH", expiresAt: stamp });
    }),
    http.delete(access, () => {
      request();
      live = false;
      return new HttpResponse(null, { status: 204 });
    }),
  );
  const { user } = show(<VendorDetailView id={vendor.id} />);
  await user.click(await screen.findByRole("button", { name: "Give a sign-in code" }));
  await screen.findByText("ABCD-EFGH");
  await user.click(button("Copy message"));
  expect(await navigator.clipboard.readText()).toContain("Open https://portal.test/vendor/setup, enter Vendor ID VN-000001 and code ABCD-EFGH.");
  await user.click(button("Done"));
  expect(screen.queryByText(/ABCD-EFGH/)).toBeNull();
  await screen.findByText(/5 tries left/);
  await user.click(button("Remove access"));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).toHaveTextContent(vendor.name + " is signed out now");
  expect(request).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Remove access" }));
  await screen.findByRole("button", { name: "Give a sign-in code" });
  expect(request).toHaveBeenCalledOnce();
  await user.click(button("Switch off"));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("ends their portal access");
});

it("pages, searches privately and filters without auditing a hover", async () => {
  const calls = vi.fn(),
    opens = vi.fn();
  const logs = vi.spyOn(console, "log").mockImplementation(() => {});
  const initialSession = sessionStorage.length;
  server.use(
    http.get(endpoint, ({ request }) => {
      const params = new URL(request.url).searchParams;
      calls(Object.fromEntries(params));
      const second = params.has("cursor");
      return HttpResponse.json({
        data: params.has("active")
          ? []
          : [second ? { ...vendor, name: "Older", isActive: false } : vendor],
        nextCursor: second ? null : "page2",
      });
    }),
    http.get(detail, () => {
      opens();
      return HttpResponse.json(vendor);
    }),
  );
  const { user, onUrlUpdate } = show(<VendorsView />);
  await user.hover(await screen.findByRole("link", { name: vendor.name }));
  expect(screen.getAllByText(/CNIC back, bank details/).length).toBeGreaterThan(0);
  await user.click(button("Next"));
  await screen.findByRole("link", { name: "Older" });
  expect(calls).toHaveBeenCalledWith({ cursor: "page2", limit: "20" });
  await user.click(button("Previous"));
  await screen.findByRole("link", { name: vendor.name });
  await user.type(screen.getByRole("searchbox"), vendor.name);
  await waitFor(() => expect(calls).toHaveBeenCalledWith({ limit: "20", search: vendor.name }));
  await chooseOption(user, screen.getByLabelText("Vendor status"), "false");
  expect(await screen.findByText("No vendors match these filters")).toBeVisible();
  expect(calls).toHaveBeenCalledWith({ limit: "20", search: vendor.name, active: "false" });
  expect(opens).not.toHaveBeenCalled();
  for (const [update] of onUrlUpdate.mock.calls)
    expect(decodeURIComponent(update.queryString.replaceAll("+", " "))).not.toContain(vendor.name);
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(initialSession);
  expect(logs).not.toHaveBeenCalled();
});

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByRole("textbox", { name: "Name" }), vendor.name);
  await user.type(screen.getByRole("textbox", { name: "Phone" }), vendor.phone);
}

it("opens the quick action, checks required fields, creates a minimal vendor and refreshes the list", async () => {
  const sent = vi.fn();
  server.use(
    http.get(endpoint, () =>
      HttpResponse.json({ data: sent.mock.calls.length ? [vendor] : [], nextCursor: null }),
    ),
    http.post(endpoint, async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json(vendor, { status: 201 });
    }),
  );
  const { user } = show(<VendorsView />, manager, "?new=true");
  await user.click(await screen.findByRole("button", { name: "Save vendor" }));
  expect(await screen.findByText("Enter the vendor's phone number")).toBeVisible();
  expect(screen.getByText("Enter the vendor's name")).toBeVisible();
  await fillRequired(user);
  await user.click(button("Save vendor"));
  expect(await screen.findByRole("link", { name: vendor.name })).toBeVisible();
  expect(sent).toHaveBeenCalledWith({ name: vendor.name, phone: vendor.phone });
});

it("confirms switching off, switches on directly and uses the PATCH response without a second audit read", async () => {
  const opened = vi.fn(),
    patch = vi.fn();
  server.use(
    http.get(detail, () => {
      opened();
      return HttpResponse.json({ ...vendor, revision: 5 });
    }),
    http.patch(detail, async ({ request }) => {
      const body = (await request.json()) as { isActive: boolean };
      patch(body);
      return HttpResponse.json({ ...vendor, ...body });
    }),
  );
  const { user } = show(<VendorDetailView id={vendor.id} />);
  await user.click(await screen.findByRole("button", { name: "Switch off" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Projects that have it keep it.");
  expect(patch).not.toHaveBeenCalled();
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Switch off" }),
  );
  await user.click(await screen.findByRole("button", { name: "Switch on" }));
  await screen.findByRole("button", { name: "Switch off" });
  expect(patch.mock.calls).toEqual([[{ isActive: false }], [{ isActive: true }]]);
  expect(opened).toHaveBeenCalledOnce();
});

function uploads(failFirstFront = false) {
  const slots = vi.fn(),
    puts = vi.fn();
  server.use(
    http.post(endpoint + "/image-uploads", async ({ request }) => {
      const { slot } = (await request.json()) as { slot: string };
      slots(slot);
      return HttpResponse.json({
        uploadUrl: "https://portal.test/files/" + slot,
        key: "quarantine/vendors/" + slot + "/" + vendor.id,
      });
    }),
    http.put("https://portal.test/files/:slot", ({ params }) => {
      puts(params.slot);
      if (failFirstFront && params.slot === "cnic_front") {
        failFirstFront = false;
        return new HttpResponse(null, { status: 500 });
      }
      return new HttpResponse(null, { status: 200 });
    }),
  );
  return { slots, puts };
}

it("reports a failed image and field errors, then reuses successful uploads after 422", async () => {
  const { slots, puts } = uploads(true);
  const sent = vi.fn(),
    close = vi.fn();
  server.use(
    http.post(endpoint, async ({ request }) => {
      sent(await request.json());
      if (sent.mock.calls.length === 1)
        return HttpResponse.json(
          {
            status: 422,
            type: "invalid",
            title: "Invalid",
            errors: [
              { path: "body.cnicFrontKey", message: "Check the front image" },
              { path: "phone", message: "Check the number" },
            ],
          },
          { status: 422 },
        );
      return HttpResponse.json(vendor, { status: 201 });
    }),
  );
  const { user } = show(<VendorFormSheet open onOpenChange={close} />);
  await fillRequired(user);
  for (const label of ["Vendor picture", "CNIC front"])
    await user.upload(screen.getByLabelText(label), file());
  expect(puts).not.toHaveBeenCalled();
  await user.click(button("Save vendor"));
  expect(await screen.findByText(/Could not upload CNIC front/)).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(vendor.name);
  expect(sent).not.toHaveBeenCalled();
  await user.click(button("Save vendor"));
  await screen.findByText("Check the number");
  expect(screen.getByLabelText("CNIC front")).toHaveAccessibleDescription("Check the front image");
  await user.click(button("Save vendor"));
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(slots.mock.calls).toEqual([["photo"], ["cnic_front"], ["cnic_front"]]);
  expect(puts.mock.calls).toEqual(slots.mock.calls);
  expect(sent.mock.calls[1]).toEqual(sent.mock.calls[0]);
  expect(sent).toHaveBeenCalledWith(
    expect.objectContaining({
      photoKey: "quarantine/vendors/photo/" + vendor.id,
      cnicFrontKey: "quarantine/vendors/cnic_front/" + vendor.id,
    }),
  );
});

it("adds bank details, replaces a picture, removes a CNIC and leaves the other image untouched", async () => {
  const { slots } = uploads();
  const sent = vi.fn();
  const initial = {
    ...vendor,
    cnicFront: picture,
    cnicBack: picture,
    photo: picture,
    missing: ["bank"],
  };
  server.use(
    http.get(detail, () => HttpResponse.json(initial)),
    http.patch(detail, async ({ request }) => {
      const body = (await request.json()) as Record<string, string>;
      sent(body);
      return HttpResponse.json({ ...initial, ...body, cnicBack: null, missing: ["cnic_back"] });
    }),
  );
  const { user } = show(<VendorDetailView id={vendor.id} />);
  await user.click(await screen.findByRole("button", { name: "Enlarge CNIC back" }));
  expect(within(screen.getByRole("dialog")).getByRole("img")).toHaveAttribute("src", picture.url);
  await user.click(button("Close"));
  await user.click(button("Edit"));
  await screen.findByRole("dialog", { name: "Edit vendor" });
  await user.type(screen.getByLabelText("Bank name"), "Example Bank");
  await user.type(screen.getByLabelText("Account title"), vendor.name);
  await user.type(screen.getByLabelText("Account number"), "001234");
  await user.upload(screen.getByLabelText("Vendor picture"), file());
  await user.click(button("Remove CNIC back"));
  await user.click(button("Save changes"));
  await screen.findByText("Example Bank");
  expect(slots.mock.calls).toEqual([["photo"]]);
  expect(sent).toHaveBeenCalledWith({
    name: vendor.name,
    phone: vendor.phone,
    photoKey: "quarantine/vendors/photo/" + vendor.id,
    cnicBackKey: null,
    bankName: "Example Bank",
    accountTitle: vendor.name,
    accountNumber: "001234",
  });
  expect(screen.queryByRole("button", { name: "Enlarge CNIC back" })).toBeNull();
  await user.click(button("Copy account number"));
  expect(await navigator.clipboard.readText()).toBe("001234");
});

it("renews private links on an open record before expiry and stops after closing", async () => {
  let calls = 0;
  server.use(
    http.get(detail, () =>
      HttpResponse.json({ ...vendor, cnicFront: { ...picture, thumbUrl: "/private/" + ++calls } }),
    ),
  );
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { unmount } = show(<VendorDetailView id={vendor.id} />);
  await waitFor(() =>
    expect(screen.getByAltText("CNIC front")).toHaveAttribute("src", "/private/1"),
  );
  expect(imageQueryOptions.refetchInterval).toBeLessThan(300000);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(imageQueryOptions.refetchInterval);
  });
  await waitFor(() =>
    expect(screen.getByAltText("CNIC front")).toHaveAttribute("src", "/private/2"),
  );
  unmount();
  await vi.advanceTimersByTimeAsync(300000);
  expect(calls).toBe(2);
});

it.each(["add", "edit"])("shows a vendor phone conflict on Phone during %s", async (mode) => {
  const message = "This phone belongs to another vendor, Ocean Traders.";
  const conflict = () =>
    HttpResponse.json(
      { type: "conflict", status: 409, title: "Conflict", errors: [{ path: "phone", message }] },
      { status: 409 },
    );
  server.use(http.post(endpoint, conflict), http.patch(detail, conflict));
  const { user } = show(
    <VendorFormSheet open vendor={mode === "edit" ? vendor : undefined} onOpenChange={vi.fn()} />,
  );
  if (mode === "add") await user.type(screen.getByLabelText(/^Name/), vendor.name);
  const phone = screen.getByLabelText(/^Phone/);
  await user.clear(phone);
  await user.type(phone, "03007654321");
  await user.click(button(mode === "edit" ? "Save changes" : "Save vendor"));
  expect(await screen.findByText(message)).toBeVisible();
  expect(phone).toHaveAccessibleDescription(message);
  expect(phone).toHaveValue("03007654321");
});

it("keeps an uploaded photo and typed bank name while loading the latest vendor", async () => {
  const { puts } = uploads();
  const sent = vi.fn();
  const latest = { ...vendor, revision: 8, name: "Updated", bankName: "New bank" };
  server.use(
    http.get(detail, () => HttpResponse.json(latest)),
    http.patch(detail, async ({ request }) => {
      sent(await request.json());
      if (sent.mock.calls.length === 1)
        return HttpResponse.json(
          { type: "record-changed", status: 409, title: "Changed", detail: "Vendor changed." },
          { status: 409 },
        );
      return HttpResponse.json(latest);
    }),
  );
  const { user } = show(
    <VendorFormSheet open vendor={{ ...vendor, revision: 7 }} onOpenChange={vi.fn()} />,
  );
  await user.type(screen.getByLabelText(/^Bank name/), "My bank");
  await user.upload(screen.getByLabelText("Vendor picture"), file());
  await user.click(button("Save changes"));
  await user.click(await screen.findByText("Load the latest details"));
  expect(await screen.findByText("Now: New bank")).toBeVisible();
  expect(screen.getByLabelText(/^Name/)).toHaveValue("Updated");
  expect(screen.getByLabelText(/^Bank name/)).toHaveValue("My bank");
  await user.click(button("Save changes"));
  await waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
  expect(sent.mock.calls[0]?.[0]).toMatchObject({ expectedRevision: 7 });
  expect(sent.mock.calls[1]?.[0]).toMatchObject({
    expectedRevision: 8,
    bankName: "My bank",
    name: "Updated",
    photoKey: sent.mock.calls[0]![0].photoKey,
  });
  expect(puts).toHaveBeenCalledOnce();
});
