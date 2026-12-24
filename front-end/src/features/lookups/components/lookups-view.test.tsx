import { chooseOption } from "@/test/controls";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LookupItem, MeResponse } from "@hope/shared";
import { SessionProvider } from "@/components/shell/session-context";
import { ApiError } from "@/lib/problem";
import { renderWithQuery } from "@/test/render";
import { LookupsView } from "@/features/lookups/components/lookups-view";

let tab = "";
vi.mock("nuqs", () => ({
  useQueryState: (_key: string, options: { defaultValue: string }) => [
    tab || options.defaultValue,
    (next: string) => void (tab = next),
  ],
}));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const series = [
  { code: "H", prefix: "FH", highestUsed: 178, lastNumber: 183, nextSerial: "FH00184-026" },
  { code: "M", prefix: "FM", highestUsed: null, lastNumber: 1060, nextSerial: "FM001061-026" },
  { code: "S", prefix: "FS", highestUsed: null, lastNumber: null, nextSerial: null },
];
const api = {
  fetchProjectSeries: vi.fn(),
  updateProjectSeries: vi.fn(),
  fetchLookupItems: vi.fn<(list: string) => Promise<{ data: LookupItem[] }>>(),
  createLookupItem: vi.fn<(list: string, body: Record<string, unknown>) => Promise<LookupItem>>(),
  updateLookupItem:
    vi.fn<(list: string, code: string, body: Record<string, unknown>) => Promise<LookupItem>>(),
};
vi.mock("@/features/lookups/api", () => ({
  projectSeriesKey: ["admin-project-series"],
  fetchProjectSeries: () => api.fetchProjectSeries(),
  updateProjectSeries: (...args: unknown[]) => api.updateProjectSeries(...args),
  lookupItemsKey: (list: string) => ["admin-lookups", list],
  fetchLookupItems: (list: string) => api.fetchLookupItems(list),
  createLookupItem: (list: string, body: Record<string, unknown>) =>
    api.createLookupItem(list, body),
  updateLookupItem: (list: string, code: string, body: Record<string, unknown>) =>
    api.updateLookupItem(list, code, body),
}));

const item = (overrides: Partial<LookupItem>): LookupItem => ({
  code: "water",
  label: "Water",
  sortOrder: 0,
  isActive: true,
  projectCode: null,
  serialSeries: null,
  bankName: null,
  accountTitle: null,
  accountNumber: null,
  details: null,
  ...overrides,
});

const session = (viewAs?: MeResponse["viewAs"]): MeResponse => ({
  user: {
    id: "u1",
    email: "admin@hopeclub.org",
    fullName: "Ada Admin",
    role: "admin",
    roleLabel: "Manager Operations",
    avatarUrl: null,
    mfa: true,
  },
  permissions: ["settings:manage"],
  dataScope: "own",
  ...(viewAs ? { viewAs } : {}),
});

const show = (viewAs?: MeResponse["viewAs"]) =>
  renderWithQuery(
    <SessionProvider session={session(viewAs)}>
      <LookupsView />
    </SessionProvider>,
  );

beforeEach(() => {
  tab = "";
  refresh.mockClear();
  for (const fn of Object.values(api)) fn.mockReset();
  api.fetchProjectSeries.mockResolvedValue({ data: series });
});

const pump = item({ code: "pump", label: "Pump", projectCode: "water", sortOrder: 3 });
const tanks = item({ code: "tank", label: "Tank", projectCode: "water", sortOrder: 8 });
const gaza = item({ code: "gaza", label: "Gaza", isActive: false });
function catalog(types: LookupItem[]) {
  api.fetchLookupItems.mockImplementation(async (list) => ({
    data:
      list === "project_names"
        ? [item({}), gaza]
        : types.slice().sort((a, b) => a.sortOrder - b.sortOrder),
  }));
  api.updateLookupItem.mockImplementation(async (_list, code, body) => {
    const current = types.find((t) => t.code === code);
    if (!current) throw Error("Unknown type");
    const changed = { ...current, ...body };
    types[types.indexOf(current)] = changed;
    return changed;
  });
  api.createLookupItem.mockImplementation(async (_list, body) => {
    const created = item({ code: "added", ...body });
    types.push(created);
    return created;
  });
}
const group = (name: string) => within(screen.getByRole("region", { name }));
const button = (name: string) => screen.getByRole("button", { name });

describe("Admin → Lookups", () => {
  it("shows the three server previews and replaces the saved number without reloading", async () => {
    catalog([]);
    const user = userEvent.setup();
    api.updateProjectSeries.mockResolvedValue({
      ...series[0],
      lastNumber: 1177,
      nextSerial: "FH001178-026",
    });
    const first = show();
    const region = within(await screen.findByRole("region", { name: "Project serials" }));
    expect(await region.findByText("FM001061-026")).toBeVisible();
    expect(region.getAllByText("Not entered yet")).toHaveLength(2);
    await user.click(button("Set number for FH"));
    const input = await screen.findByRole("spinbutton");
    expect(input).toHaveValue(183);
    await user.clear(input);
    await user.type(input, "1177");
    await user.click(button("Save"));
    expect(await region.findByText("FH001178-026")).toBeVisible();
    expect(api.updateProjectSeries).toHaveBeenCalledWith("H", { lastNumber: 1177 });
    first.unmount();
    show();
    await screen.findByText("FH00184-026");
    expect(api.fetchProjectSeries).toHaveBeenCalledTimes(2);
  });

  it("rejects blank, negative and fractional values and keeps the server's field error", async () => {
    catalog([]);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Set number for FS" }));
    const input = await screen.findByRole("spinbutton");
    for (const value of ["", "-1", "2.5"]) {
      await user.clear(input);
      if (value) await user.type(input, value);
      await user.click(button("Save"));
      expect(await screen.findByRole("alert")).toHaveTextContent(/Enter/);
    }
    expect(api.updateProjectSeries).not.toHaveBeenCalled();
    api.updateProjectSeries.mockRejectedValueOnce(
      new ApiError({
        status: 422,
        type: "validation",
        title: "Validation",
        errors: [{ path: "lastNumber", message: "A project already has number 50." }],
      }),
    );
    await user.clear(input);
    await user.type(input, "0");
    await user.click(button("Save"));
    expect(await screen.findByText("A project already has number 50.")).toBeVisible();
    expect(input).toHaveValue(0);
    expect(api.updateProjectSeries).toHaveBeenCalledWith("S", { lastNumber: 0 });
  });

  it("suggests a serial until overridden, shows it on the row and edits the saved choice", async () => {
    catalog([pump]);
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Add type to Water" }));
    const name = await screen.findByLabelText(/^Name/);
    const select = screen.getByLabelText("Serial");
    await user.type(name, "H-Full");
    expect(select).toHaveValue("H");
    await chooseOption(user, select, "M");
    await user.clear(name);
    await user.type(name, "Solar");
    expect(select).toHaveValue("M");
    await user.click(button("Add"));
    await waitFor(() => expect(group("Water").getByText("FM")).toBeVisible());
    expect(api.createLookupItem).toHaveBeenCalledWith("project_types", {
      label: "Solar",
      projectCode: "water",
      serialSeries: "M",
    });
    await user.click(button("Edit Solar"));
    const editing = await screen.findByLabelText("Serial");
    expect(editing).toHaveValue("M");
    expect(editing).toHaveAccessibleDescription("Applies to projects added from now on.");
    await chooseOption(user, editing, "");
    await user.click(button("Save changes"));
    await waitFor(() => expect(group("Water").queryByText("FM")).toBeNull());
    expect(api.updateLookupItem).toHaveBeenCalledWith(
      "project_types",
      "added",
      expect.objectContaining({ serialSeries: null }),
    );
  });

  it("does not read the series without settings:manage", () => {
    renderWithQuery(
      <SessionProvider session={{ ...session(), permissions: ["users:manage"] }}>
        <LookupsView />
      </SessionProvider>,
    );
    expect(api.fetchProjectSeries).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("opens legacy type links on Projects and groups only the linked types", async () => {
    tab = "project_types";
    catalog([pump, { ...tanks, projectCode: "gaza" }]);
    show();
    await screen.findByText("Pump");
    expect(screen.getByRole("tab", { name: "Projects" })).toHaveAttribute("aria-selected", "true");
    expect(group("Water").queryByText("Tank")).toBeNull();
    expect(group("Gaza").getByText("Tank")).toBeVisible();
    expect(group("Gaza").getByText("Not offered while Gaza is switched off")).toBeVisible();
    expect(screen.queryByText("Not linked yet")).toBeNull();
    const water = screen.getByRole("button", { name: /Water\s*1 type/ });
    expect(water).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(water);
    expect(water).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(water.getAttribute("aria-controls")!)).toHaveAttribute("hidden");
  });
  it("adds a type within an empty project and refreshes the form lookups", async () => {
    catalog([]);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: /Water\s*No types/ }));
    expect(group("Water").getByText(/^No types yet/)).toBeVisible();
    await user.click(button("Add type to Water"));
    const dialog = within(await screen.findByRole("dialog", { name: "Add a type to Water" }));
    expect(dialog.getByLabelText(/^Project/)).toHaveValue("water");
    await user.type(dialog.getByLabelText(/^Name/), "New pump");
    await user.click(dialog.getByRole("button", { name: "Add" }));
    await screen.findByText("New pump");
    expect(api.createLookupItem).toHaveBeenCalledWith("project_types", {
      projectCode: "water",
      label: "New pump",
      serialSeries: null,
    });
    expect(refresh).toHaveBeenCalled();
  });
  it("links an orphan and moves and renames it without unlinking", async () => {
    catalog([{ ...pump, projectCode: null }]);
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Choose project for Pump" }));
    const parent = await screen.findByRole("combobox", { name: "Project" });
    await user.click(parent);
    expect(screen.getByRole("option", { name: "Gaza (switched off)" })).toBeVisible();
    await user.keyboard("{Escape}");
    await chooseOption(user, parent, "water");
    await user.click(button("Save changes"));
    await waitFor(() => expect(screen.queryByText("Not linked yet")).toBeNull());
    await user.click(group("Water").getByRole("button", { name: "Edit Pump" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("combobox", { name: "Project" }));
    expect(screen.queryByRole("option", { name: "Choose project" })).toBeNull();
    await user.keyboard("{Escape}");
    await chooseOption(user, screen.getByRole("combobox", { name: "Project" }), "gaza");
    await user.type(screen.getByLabelText(/^Name/), " A");
    await user.click(button("Save changes"));
    await waitFor(() => expect(group("Gaza").getByText("Pump A")).toBeVisible());
    expect(group("Water").queryByText("Pump")).toBeNull();
    expect(api.updateLookupItem).toHaveBeenLastCalledWith("project_types", "pump", {
      label: "Pump A",
      serialSeries: null,
      projectCode: "gaza",
    });
  });
  it("reports duplicate names and invalid parents on the fields", async () => {
    catalog([pump]);
    api.updateLookupItem.mockRejectedValueOnce(
      new ApiError({
        status: 409,
        title: "Conflict",
        type: "conflict",
        errors: [
          { path: "label", message: "Name in use" },
          { path: "body.projectCode", message: "Invalid parent" },
        ],
      }),
    );
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit Pump" }));
    await user.click(await screen.findByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Name in use")).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Project" })).toHaveAccessibleDescription(
      "Invalid parent",
    );
  });
  it("reorders only siblings across position gaps and switches a type off and on", async () => {
    catalog([
      pump,
      tanks,
      item({ code: "other", label: "Rations", projectCode: "gaza", sortOrder: 5 }),
    ]);
    show();
    const user = userEvent.setup();
    await screen.findByText("Tank");
    expect(button("Move Tank down")).toBeDisabled();
    expect(button("Move Rations up")).toBeDisabled();
    await user.click(button("Move Tank up"));
    await waitFor(() => expect(button("Move Pump up")).toBeEnabled());
    expect(button("Move Tank up")).toBeDisabled();
    expect(api.updateLookupItem).toHaveBeenCalledWith("project_types", "tank", { sortOrder: 3 });
    expect(api.updateLookupItem).toHaveBeenCalledWith("project_types", "pump", { sortOrder: 8 });
    expect(api.updateLookupItem).toHaveBeenCalledTimes(2);
    await user.click(button("Switch off Pump"));
    await user.click(await screen.findByRole("button", { name: "Switch on Pump" }));
    await screen.findByRole("button", { name: "Switch off Pump" });
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("opens on Projects, in the order the owner listed the tabs", async () => {
    catalog([]);
    show();

    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Projects",
      "Paid Via",
      "Source",
    ]);
    expect(screen.getByRole("tab", { name: "Projects" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("region", { name: "Water" })).toBeInTheDocument();
    expect(api.fetchLookupItems).toHaveBeenCalledWith("project_names");
    // A switched-off entry stays listed, and says so.
    const gaza = screen.getByRole("region", { name: "Gaza" });
    expect(within(gaza).getByText("Switched off")).toBeInTheDocument();
    expect(within(gaza).getByRole("button", { name: "Switch on Gaza" })).toBeInTheDocument();
  });

  it("adds an entry, and shows the API's refusal of a duplicate under the name", async () => {
    catalog([pump]);
    api.createLookupItem.mockRejectedValueOnce(
      new ApiError({
        type: "https://api.hopeclub.org/problems/conflict",
        title: "Conflict",
        status: 409,
        errors: [{ path: "label", message: "This name is already in the list" }],
      }),
    );
    api.createLookupItem.mockResolvedValueOnce(
      item({ code: "orphan_care", label: "Orphan care", sortOrder: 1 }),
    );
    show();
    const user = userEvent.setup({ delay: null });

    await user.click(await screen.findByRole("button", { name: "Add project" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(
      await within(dialog).findByText("Enter a name of at least 2 characters"),
    ).toBeInTheDocument();
    expect(api.createLookupItem).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/^Name/), "Water");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(await within(dialog).findByText("This name is already in the list")).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Name/));
    await user.type(within(dialog).getByLabelText(/^Name/), "Orphan care");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(api.createLookupItem).toHaveBeenLastCalledWith("project_names", {
        label: "Orphan care",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps bank details on Paid Via, and sends a cleared detail as empty", async () => {
    tab = "payment_methods";
    const ubl = item({
      code: "hc_ubl",
      label: "HC UBL",
      bankName: "United Bank Limited",
      accountTitle: "HOPE Club",
      accountNumber: "PK36UNIL0001",
      details: "Main branch",
    });
    api.fetchLookupItems.mockResolvedValue({ data: [ubl] });
    api.updateLookupItem.mockResolvedValue(ubl);
    show();
    const user = userEvent.setup({ delay: null });

    const row = await screen.findByRole("row", { name: /HC UBL/ });
    expect(row).toHaveTextContent("United Bank Limited · HOPE Club");
    expect(row).toHaveTextContent("PK36UNIL0001");

    await user.click(within(row).getByRole("button", { name: "Edit HC UBL" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText(/Account number or IBAN/)).toHaveValue("PK36UNIL0001");
    await user.clear(within(dialog).getByLabelText(/Other details/));
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.updateLookupItem).toHaveBeenCalledWith("payment_methods", "hc_ubl", {
        label: "HC UBL",
        bankName: "United Bank Limited",
        accountTitle: "HOPE Club",
        accountNumber: "PK36UNIL0001",
        details: null,
      }),
    );
  });

  it("switches an entry off with one click", async () => {
    catalog([pump]);
    api.updateLookupItem.mockResolvedValue(item({ isActive: false }));
    show();
    await userEvent
      .setup({ delay: null })
      .click(await screen.findByRole("button", { name: "Switch off Water" }));
    await waitFor(() =>
      expect(api.updateLookupItem).toHaveBeenCalledWith("project_names", "water", {
        isActive: false,
      }),
    );
  });

  it("shows the lists but offers no changes in a read-only view", async () => {
    catalog([pump, { ...tanks, projectCode: null }]);
    show({ id: "v1", expiresAt: new Date(Date.now() + 60_000).toISOString(), canWrite: false });
    expect(await screen.findByRole("region", { name: "Water" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Switch off/ })).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button").map((button) => button.getAttribute("aria-expanded")),
    ).toEqual(["true", "false"]);
  });
});
