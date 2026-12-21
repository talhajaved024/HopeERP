import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { Project, MeResponse } from "@hope/shared";
import { SessionProvider } from "@/components/shell/session-context";
import { LookupsProvider } from "@/components/shell/lookups-context";
import { renderWithQuery } from "@/test/render";
import { TEST_LOOKUPS } from "@/test/lookups";
import { ProjectFormSheet } from "./project-form-sheet";
import ProjectMap from "./project-map";
import { ProjectBoard } from "./project-board";
import { ProjectDetailView } from "./project-detail-view";
import { ProjectsView } from "./projects-view";
import { ProjectProgress } from "@/features/donor-portal/components/donor-parts";
import { NewDonationSheet } from "@/features/donations/components/new-donation-sheet";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("maplibre-gl", () => ({
  setWorkerUrl: vi.fn(),
  Map: class {
    addControl = vi.fn();
    jumpTo = vi.fn();
    remove = vi.fn();
  },
  NavigationControl: class {},
  Marker: class {
    setLngLat() {
      return this;
    }
    addTo() {
      return this;
    }
    remove = vi.fn();
  },
}));
const endpoint = "https://portal.test/bff";
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const at = "2026-12-21T00:00:00Z";
const project: Project = {
  id: "10000000-0000-4000-8000-000000000001",
  projectCode: "HP-1",
  title: "Gaza",
  projectType: null,
  vendor: null,
  representative: null,
  deploymentArea: "North",
  address: null,
  mapsUrl: null,
  latitude: null,
  longitude: null,
  estimatedCost: null,
  currency: "PKR",
  status: "planned",
  progressPct: 0,
  startDate: null,
  completionDate: null,
  allocated: "0.00",
  fundingGap: null,
  donorCount: 0,
  completionNote: null,
  createdAt: at,
  updatedAt: at,
};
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
  permissions: ["projects:read", "allocations:write", "donations:write"],
  dataScope: "all",
};
const lookups = {
  ...TEST_LOOKUPS,
  projectNames: [...TEST_LOOKUPS.projectNames, { code: "aid", label: "Aid" }],
  projectTypes: [
    ...TEST_LOOKUPS.projectTypes,
    { code: "food", label: "Food", projectCode: "aid" },
    { code: "shelter", label: "Shelter", projectCode: "aid" },
    { code: "other", label: "Other", projectCode: null },
  ],
};
const title = () => screen.getByLabelText(/^Title/);
const type = () => screen.getByLabelText(/^Type/);
const options = () =>
  within(type())
    .getAllByRole("option")
    .map((o) => o.textContent);
function show(saved?: Project, catalog = lookups) {
  renderWithQuery(
    <LookupsProvider lookups={catalog}>
      <ProjectFormSheet open onOpenChange={vi.fn()} project={saved} />
    </LookupsProvider>,
  );
  return userEvent.setup();
}
it("waits for Title, selects the only type and clears it when the title changes", async () => {
  const user = show();
  expect(type()).toBeDisabled();
  expect(type()).toHaveDisplayValue("Choose a project first");
  await user.selectOptions(title(), "Water");
  expect(type()).toBeRequired();
  expect(type()).toHaveValue("Water Bottles");
  expect(options()).toEqual(["Choose a type…", "Water Bottles"]);
  await user.selectOptions(title(), "Aid");
  expect(type()).toHaveValue("");
  expect(options()).toEqual(["Choose a type…", "Food", "Shelter"]);
  await user.click(screen.getByText("Create project"));
  expect(await screen.findByText("Choose a project type")).toBeVisible();
  await user.selectOptions(type(), "Food");
  await user.selectOptions(title(), "Gaza");
  expect(type()).toBeDisabled();
  expect(type()).toHaveValue("");
  expect(type()).toHaveAccessibleDescription("Gaza has no types");
});
it("does not carry a shared label to another project with multiple choices", async () => {
  const user = show(undefined, {
    ...lookups,
    projectTypes: [
      ...lookups.projectTypes,
      { code: "aid_water", label: "Water Bottles", projectCode: "aid" },
    ],
  });
  await user.selectOptions(title(), "Water");
  await user.selectOptions(title(), "Aid");
  expect(options()).toContain("Water Bottles");
  expect(type()).toHaveValue("");
});
it("keeps a saved empty type when the title has since gained a type", async () => {
  const sent = vi.fn();
  server.use(
    http.patch(endpoint + "/projects/" + project.id, async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json(project);
    }),
  );
  const user = show({ ...project, title: "Water" });
  expect(type()).toHaveValue("");
  expect(type()).not.toBeRequired();
  await user.type(screen.getByLabelText(/^Representative/), "Representative");
  await user.click(screen.getByText("Save changes"));
  await waitFor(() =>
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Water",
        projectType: null,
        representative: "Representative",
      }),
    ),
  );
});
it("creates a project without a type and omits the empty field", async () => {
  const sent = vi.fn();
  server.use(
    http.post(endpoint + "/projects", async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json(project);
    }),
  );
  const user = show();
  await user.selectOptions(title(), "Water");
  await user.selectOptions(title(), "Gaza");
  await user.click(screen.getByText("Create project"));
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
  expect(sent.mock.calls[0]?.[0]).not.toHaveProperty("projectType");
});
it("offers all distinct active labels alongside a legacy title's saved type", async () => {
  const user = show({ ...project, title: "Legacy", projectType: "Former" });
  expect(options()).toEqual([
    "Choose a type…",
    "Former",
    "Water Bottles",
    "Food",
    "Shelter",
    "Other",
  ]);
  expect(type()).toHaveValue("Former");
  await user.selectOptions(title(), "Water");
  expect(options()).not.toContain("Former");
  await user.selectOptions(title(), "Legacy");
  expect(type()).toHaveValue("Former");
});
it("retains an old type on an otherwise typeless project until the name changes", async () => {
  const user = show({ ...project, projectType: "Moved" });
  expect(type()).toHaveValue("Moved");
  expect(type()).toBeEnabled();
  await user.selectOptions(title(), "Aid");
  expect(type()).toHaveValue("");
  expect(options()).not.toContain("Moved");
});
it("preserves the saved value for a listed project and sends null when changing to a name without types", async () => {
  const sent = vi.fn();
  server.use(
    http.patch(endpoint + "/projects/" + project.id, async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json(project);
    }),
  );
  const user = show({ ...project, title: "Water", projectType: "Retired" });
  expect(options()).toEqual(["Choose a type…", "Retired", "Water Bottles"]);
  expect(type()).toHaveValue("Retired");
  await user.selectOptions(title(), "Gaza");
  await user.click(screen.getByText("Save changes"));
  await waitFor(() =>
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Gaza", projectType: null }),
    ),
  );
});
const empty = { data: [], nextCursor: null };
function get(path: string, data: object) {
  server.use(http.get(endpoint + path, () => HttpResponse.json(data)));
}
it("shows the deployment area without a type in the grid, board, project details and donor progress", async () => {
  get("/projects", { ...empty, data: [project] });
  get("/projects/" + project.id, { ...project, allocatedReceived: "0.00", familiesServed: 0 });
  get("/projects/" + project.id + "/images", empty);
  get("/projects/" + project.id + "/beneficiaries", empty);
  get("/allocations", empty);
  const { container } = renderWithQuery(
    <SessionProvider session={session}>
      <NuqsTestingAdapter>
        <ProjectsView mapTileUrl="" />
        <ProjectBoard projects={[project]} canWrite={false} />
        <ProjectDetailView id={project.id} />
        <ProjectProgress
          project={{
            ...project,
            amount: "10.00",
            statusLabel: { label: "Planned", tone: "neutral" },
          }}
        />
      </NuqsTestingAdapter>
    </SessionProvider>,
  );
  await waitFor(() => expect(screen.getAllByText("North").length).toBeGreaterThanOrEqual(4));
  expect(container.textContent).not.toMatch(/null|· North/);
  expect(screen.queryByText("Type", { selector: "dt" })).toBeNull();
});
it("shows the project link and code on the map without a type", () => {
  renderWithQuery(
    <ProjectMap projects={[{ ...project, latitude: 30, longitude: 70 }]} tileUrl="" />,
  );
  const list = screen.getByRole("list", { name: "Projects on the map" });
  expect(within(list).getByRole("link", { name: "Gaza" })).toHaveAttribute(
    "href",
    "/projects/" + project.id,
  );
  expect(list).toHaveTextContent(project.projectCode);
  expect(list).not.toHaveTextContent(/null|·/);
});
it("shows a clean donation hint and review without a type", async () => {
  get("/projects", { ...empty, data: [project] });
  get("/campaigns", empty);
  get("/donations", empty);
  const donor = {
    id: "10000000-0000-4000-8000-000000000002",
    fullName: "Ali",
    donorCode: "DN-1",
    city: null,
    email: null,
    phone: null,
    country: null,
    notes: null,
    gender: null,
    mine: true,
    createdAt: at,
    updatedAt: at,
  };
  const user = userEvent.setup();
  renderWithQuery(
    <SessionProvider session={session}>
      <NewDonationSheet open donor={donor} onOpenChange={vi.fn()} />
    </SessionProvider>,
  );
  await screen.findByRole("option", { name: /Gaza/ });
  await user.selectOptions(screen.getByLabelText(/^Project/), project.id);
  expect(screen.getByText("The whole donation is allocated to this project.")).toBeVisible();
  await user.type(screen.getByLabelText(/^Amount/), "100");
  for (let i = 0; i < 2; i++) await user.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText("Whole donation allocated")).toBeVisible();
  expect(screen.getByRole("dialog").textContent).not.toContain("null");
});
