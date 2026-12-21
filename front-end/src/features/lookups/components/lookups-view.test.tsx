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
  useQueryState: (_key: string, options: { defaultValue: string }) => [tab || options.defaultValue, (next: string) => void (tab = next)],
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const api = {
  fetchLookupItems: vi.fn<(list: string) => Promise<{ data: LookupItem[] }>>(),
  createLookupItem: vi.fn<(list: string, body: Record<string, unknown>) => Promise<LookupItem>>(),
  updateLookupItem: vi.fn<(list: string, code: string, body: Record<string, unknown>) => Promise<LookupItem>>(),
};
vi.mock("@/features/lookups/api", () => ({
  lookupItemsKey: (list: string) => ["admin-lookups", list],
  fetchLookupItems: (list: string) => api.fetchLookupItems(list),
  createLookupItem: (list: string, body: Record<string, unknown>) => api.createLookupItem(list, body),
  updateLookupItem: (list: string, code: string, body: Record<string, unknown>) => api.updateLookupItem(list, code, body),
}));

const item = (overrides: Partial<LookupItem>): LookupItem => ({
  code: "water",
  label: "Water",
  sortOrder: 0,
  isActive: true,
  projectCode: null,
  bankName: null,
  accountTitle: null,
  accountNumber: null,
  details: null,
  ...overrides,
});

const session = (viewAs?: MeResponse["viewAs"]): MeResponse => ({
  user: { id: "u1", email: "admin@hopeclub.org", fullName: "Ada Admin", role: "admin", roleLabel: "Manager Operations", avatarUrl: null, mfa: true },
  permissions: ["users:manage"],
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
  for (const fn of Object.values(api)) fn.mockReset();
});

describe("Admin → Lookups", () => {
  it("opens on Projects, in the order the owner listed the tabs", async () => {
    api.fetchLookupItems.mockResolvedValue({ data: [item({}), item({ code: "gaza", label: "Gaza", sortOrder: 1, isActive: false })] });
    show();

    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Projects", "Paid Via", "Project Type", "Source"]);
    expect(screen.getByRole("tab", { name: "Projects" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("cell", { name: "Water" })).toBeInTheDocument();
    expect(api.fetchLookupItems).toHaveBeenCalledWith("project_names");
    // A switched-off entry stays listed, and says so.
    const gaza = screen.getByRole("row", { name: /Gaza/ });
    expect(within(gaza).getByText("Switched off")).toBeInTheDocument();
    expect(within(gaza).getByRole("button", { name: "Switch on Gaza" })).toBeInTheDocument();
  });

  it("adds an entry, and shows the API's refusal of a duplicate under the name", async () => {
    api.fetchLookupItems.mockResolvedValue({ data: [item({})] });
    api.createLookupItem.mockRejectedValueOnce(
      new ApiError({ type: "https://api.hopeclub.org/problems/conflict", title: "Conflict", status: 409, errors: [{ path: "label", message: "This name is already in the list" }] }),
    );
    api.createLookupItem.mockResolvedValueOnce(item({ code: "orphan_care", label: "Orphan care", sortOrder: 1 }));
    show();
    const user = userEvent.setup({ delay: null });

    await user.click(await screen.findByRole("button", { name: "Add project name" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(await within(dialog).findByText("Enter a name of at least 2 characters")).toBeInTheDocument();
    expect(api.createLookupItem).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/^Name/), "Water");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(await within(dialog).findByText("This name is already in the list")).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Name/));
    await user.type(within(dialog).getByLabelText(/^Name/), "Orphan care");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.createLookupItem).toHaveBeenLastCalledWith("project_names", { label: "Orphan care" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps bank details on Paid Via, and sends a cleared detail as empty", async () => {
    tab = "payment_methods";
    const ubl = item({ code: "hc_ubl", label: "HC UBL", bankName: "United Bank Limited", accountTitle: "HOPE Club", accountNumber: "PK36UNIL0001", details: "Main branch" });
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
    api.fetchLookupItems.mockResolvedValue({ data: [item({})] });
    api.updateLookupItem.mockResolvedValue(item({ isActive: false }));
    show();
    await userEvent.setup({ delay: null }).click(await screen.findByRole("button", { name: "Switch off Water" }));
    await waitFor(() => expect(api.updateLookupItem).toHaveBeenCalledWith("project_names", "water", { isActive: false }));
  });

  it("shows the lists but offers no changes in a read-only view", async () => {
    api.fetchLookupItems.mockResolvedValue({ data: [item({})] });
    show({ id: "v1", expiresAt: new Date(Date.now() + 60_000).toISOString(), canWrite: false });
    expect(await screen.findByRole("cell", { name: "Water" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add project name" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Switch off/ })).not.toBeInTheDocument();
  });
});
