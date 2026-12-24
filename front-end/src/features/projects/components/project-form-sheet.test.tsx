import { chooseOption, openChoices } from "@/test/controls";
import { useProject } from "../hooks/use-projects";
import { fireEvent, screen, within, waitFor } from "@testing-library/react";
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
const server = setupServer(
  http.get(endpoint + "/vendors/options", () => HttpResponse.json({ data: [] })),
);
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
    { code: "food", label: "Food", projectCode: "aid", serialSeries: null },
    { code: "shelter", label: "Shelter", projectCode: "aid", serialSeries: null },
    { code: "other", label: "Other", projectCode: null, serialSeries: null },
  ],
};
const title = () => screen.getByLabelText(/^Title/);
const type = () => screen.getByLabelText(/^Type/);
async function options(user: ReturnType<typeof userEvent.setup>) {
  const choices = await openChoices(user, type());
  const labels = choices.map(option => option.textContent);
  await user.keyboard("{Escape}");
  return labels;
}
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
  expect(type()).toHaveTextContent("Choose a project first");
  await chooseOption(user, title(), "Water");
  expect(type()).toBeRequired();
  expect(type()).toHaveValue("Water Bottles");
  expect(await options(user)).toEqual(["Choose a type…", "Water Bottles"]);
  await chooseOption(user, title(), "Aid");
  expect(type()).toHaveValue("");
  expect(await options(user)).toEqual(["Choose a type…", "Food", "Shelter"]);
  await user.click(screen.getByText("Create project"));
  expect(await screen.findByText("Choose a project type")).toBeVisible();
  await chooseOption(user, type(), "Food");
  await chooseOption(user, title(), "Gaza");
  expect(type()).toBeDisabled();
  expect(type()).toHaveValue("");
  expect(type()).toHaveAccessibleDescription("Gaza has no types");
});
it("does not carry a shared label to another project with multiple choices", async () => {
  const user = show(undefined, {
    ...lookups,
    projectTypes: [
      ...lookups.projectTypes,
      { code: "aid_water", label: "Water Bottles", projectCode: "aid", serialSeries: null },
    ],
  });
  await chooseOption(user, title(), "Water");
  await chooseOption(user, title(), "Aid");
  expect(await options(user)).toContain("Water Bottles");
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
  await chooseOption(user, title(), "Water");
  await chooseOption(user, title(), "Gaza");
  await user.click(screen.getByText("Create project"));
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
  expect(sent.mock.calls[0]?.[0]).not.toHaveProperty("projectType");
  expect(sent.mock.calls[0]?.[0]).not.toHaveProperty("vendorId");
});
it("offers all distinct active labels alongside a legacy title's saved type", async () => {
  const user = show({ ...project, title: "Legacy", projectType: "Former" });
  expect(await options(user)).toEqual([
    "Choose a type…",
    "Former",
    "Water Bottles",
    "Food",
    "Shelter",
    "Other",
  ]);
  expect(type()).toHaveValue("Former");
  await chooseOption(user, title(), "Water");
  expect(await options(user)).not.toContain("Former");
  await chooseOption(user, title(), "Legacy");
  expect(type()).toHaveValue("Former");
});
it("retains an old type on an otherwise typeless project until the name changes", async () => {
  const user = show({ ...project, projectType: "Moved" });
  expect(type()).toHaveValue("Moved");
  expect(type()).toBeEnabled();
  await chooseOption(user, title(), "Aid");
  expect(type()).toHaveValue("");
  expect(await options(user)).not.toContain("Moved");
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
  expect(await options(user)).toEqual(["Choose a type…", "Retired", "Water Bottles"]);
  expect(type()).toHaveValue("Retired");
  await chooseOption(user, title(), "Gaza");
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
  get("/projects/" + project.id + "/videos", empty);
  get("/projects/" + project.id + "/uploads", empty);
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
  await chooseOption(user, screen.getByRole("combobox", { name: /^Project\s*Optional/ }), "Gaza");
  await user.click(screen.getByRole("combobox", { name: /Which project/ }));
  await user.click(await screen.findByRole("option", { name: new RegExp(project.projectCode) }));
  expect(screen.getByText("The whole donation is allocated to this project.")).toBeVisible();
  await user.type(screen.getByLabelText(/^Amount/), "100");
  for (let i = 0; i < 2; i++) await user.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText("Whole donation allocated")).toBeVisible();
  expect(screen.getByRole("dialog").textContent).not.toContain("null");
});

const firstVendor = {
  id: "10000000-0000-4000-8000-000000000021",
  name: "Harbour Works",
  vendorCode: "VN-000021",
};
const secondVendor = {
  ...firstVendor,
  id: "10000000-0000-4000-8000-000000000022",
  vendorCode: "VN-000022",
};
const vendorBox = () => screen.getByRole("combobox", { name: /Vendor/ });

it("selects a vendor by ID even with duplicate names, and shows a rejected selection on the field", async () => {
  get("/vendors/options", { data: [firstVendor, secondVendor] });
  const sent = vi.fn();
  server.use(
    http.post(endpoint + "/projects", async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json(
        {
          status: 422,
          title: "Invalid",
          type: "invalid",
          errors: [{ path: "vendorId", message: "Choose an active vendor" }],
        },
        { status: 422 },
      );
    }),
  );
  const user = show();
  await chooseOption(user, title(), "Gaza");
  await waitFor(() => expect(vendorBox()).toBeEnabled());
  await user.click(vendorBox());
  await user.type(screen.getByPlaceholderText("Search vendors by name or ID"), "022");
  expect(screen.queryByRole("option", { name: /VN-000021/ })).toBeNull();
  await user.click(screen.getByRole("option", { name: /Harbour Works.*VN-000022/ }));
  await user.click(screen.getByText("Create project"));
  expect(await screen.findByText("Choose an active vendor")).toBeVisible();
  expect(sent).toHaveBeenCalledWith(expect.objectContaining({ vendorId: secondVendor.id }));
});

it.each([
  ["change", /VN-000022/, secondVendor.id],
  ["remove", /No vendor/, null],
] as const)(
  "can %s a vendor even if the existing one is switched off",
  async (_action, label, expected) => {
    get("/vendors/options", { data: [secondVendor] });
    const sent = vi.fn();
    server.use(
      http.patch(endpoint + "/projects/" + project.id, async ({ request }) => {
        sent(await request.json());
        return HttpResponse.json(project);
      }),
    );
    const user = show({ ...project, vendor: firstVendor });
    await waitFor(() => expect(vendorBox()).toBeEnabled());
    expect(vendorBox()).toHaveTextContent(firstVendor.vendorCode);
    await user.click(vendorBox());
    expect(screen.getByRole("option", { name: /VN-000021/ })).toBeVisible();
    await user.click(screen.getByRole("option", { name: label }));
    await user.click(screen.getByText("Save changes"));
    await waitFor(() =>
      expect(sent).toHaveBeenCalledWith(expect.objectContaining({ vendorId: expected })),
    );
  },
);

it.each([true, false])(
  "leaves the saved vendor alone when editing other fields (options fail: %s)",
  async (fail) => {
    const sent = vi.fn();
    server.use(
      http.get(endpoint + "/vendors/options", () =>
        fail ? new HttpResponse(null, { status: 503 }) : HttpResponse.json({ data: [] }),
      ),
      http.patch(endpoint + "/projects/" + project.id, async ({ request }) => {
        sent(await request.json());
        return HttpResponse.json(project);
      }),
    );
    const user = show({ ...project, vendor: firstVendor });
    if (fail)
      expect(await screen.findByText(/Saving will leave the vendor unchanged/)).toBeVisible();
    else await waitFor(() => expect(vendorBox()).toBeEnabled());
    expect(vendorBox()).toHaveTextContent(firstVendor.vendorCode);
    await user.type(screen.getByLabelText(/^Representative/), "Staff");
    await user.click(screen.getByText("Save changes"));
    await waitFor(() => expect(sent).toHaveBeenCalledOnce());
    expect(sent.mock.calls[0]?.[0]).not.toHaveProperty("vendorId");
  },
);

it.each([true, false])(
  "shows just the vendor reference on a project and gates the link (manage: %s)",
  async (manage) => {
    get("/projects/" + project.id, {
      ...project,
      vendor: firstVendor,
      allocatedReceived: "0.00",
      familiesServed: 0,
    });
    get("/projects/" + project.id + "/images", empty);
    get("/projects/" + project.id + "/videos", empty);
    get("/projects/" + project.id + "/uploads", empty);
    get("/projects/" + project.id + "/beneficiaries", empty);
    get("/allocations", empty);
    renderWithQuery(
      <SessionProvider
        session={{
          ...session,
          permissions: manage ? [...session.permissions, "vendors:manage"] : session.permissions,
        }}
      >
        <ProjectDetailView id={project.id} />
      </SessionProvider>,
    );
    const row = (await screen.findByText("Vendor", { selector: "dt" })).parentElement!;
    expect(row).toHaveTextContent(firstVendor.vendorCode);
    expect(row).toHaveTextContent(firstVendor.name);
    if (manage)
      expect(within(row).getByRole("link")).toHaveAttribute("href", "/vendors/" + firstVendor.id);
    else expect(within(row).queryByRole("link")).toBeNull();
  },
);

it("renders donor progress without exposing or fetching the project vendor", () => {
  const request = vi.spyOn(globalThis, "fetch");
  try {
    const staffProject = { ...project, vendor: firstVendor };
    const { container } = renderWithQuery(
      <ProjectProgress
        project={{
          ...staffProject,
          amount: "10.00",
          statusLabel: { label: "Planned", tone: "neutral" },
        }}
      />,
    );
    expect(container).toHaveTextContent(project.title);
    expect(container).not.toHaveTextContent(/vendor|Harbour Works|VN-000021/i);
    expect(container.querySelector('a[href*="/vendors"]')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  } finally {
    request.mockRestore();
  }
});

it("keeps a rejected series change on Type without losing the other edits", async () => {
  const message = "This type must stay in the FH series";
  server.use(
    http.patch(endpoint + "/projects/" + project.id, () =>
      HttpResponse.json(
        {
          status: 422,
          type: "validation",
          title: "Invalid",
          errors: [{ path: "projectType", message }],
        },
        { status: 422 },
      ),
    ),
  );
  const user = show({
    ...project,
    title: "Water",
    projectType: "H-Half",
    projectCode: "FH101178-026",
  });
  await chooseOption(user, type(), "Water Bottles");
  const rep = screen.getByLabelText(/^Representative/);
  await user.type(rep, "Saved draft");
  await user.click(screen.getByText("Save changes"));
  expect(await screen.findByText(message)).toBeVisible();
  expect(type()).toHaveAccessibleDescription(message);
  expect(type()).toHaveValue("Water Bottles");
  expect(rep).toHaveValue("Saved draft");
});

it("keeps the opened revision during a background project refetch and merges only on request", async () => {
  const path = endpoint + "/projects/" + project.id;
  const original = { ...project, revision: 3 };
  const latest = {
    ...original,
    revision: 4,
    representative: "Colleague",
    address: "Updated address",
  };
  const sent = vi.fn();
  let current = original;
  server.use(
    http.get(path, () => HttpResponse.json(current)),
    http.patch(path, async ({ request }) => {
      const body = await request.json();
      sent(body);
      if (sent.mock.calls.length === 1)
        return HttpResponse.json(
          {
            type: "record-changed",
            status: 409,
            title: "Changed",
            detail: "Colleague changed this project.",
          },
          { status: 409 },
        );
      return HttpResponse.json(latest);
    }),
  );
  function Page() {
    const query = useProject(project.id);
    return (
      <>
        <output data-testid="revision">{query.data?.revision}</output>
        <button onClick={() => void query.refetch()}>Refetch</button>
        {query.data && <ProjectFormSheet open project={query.data} onOpenChange={vi.fn()} />}
      </>
    );
  }
  renderWithQuery(<Page />);
  const user = userEvent.setup();
  const rep = await screen.findByLabelText(/^Representative/);
  await user.type(rep, "My draft");
  current = latest;
  fireEvent.click(screen.getByText("Refetch"));
  await waitFor(() => expect(screen.getByTestId("revision")).toHaveTextContent("4"));
  await user.click(screen.getByText("Save changes"));
  const reload = await screen.findByRole("button", { name: "Load the latest details" });
  expect(screen.getByRole("alert")).toHaveTextContent("Colleague changed this project.");
  expect(reload).toHaveFocus();
  expect(sent.mock.calls[0]?.[0]).toMatchObject({
    expectedRevision: 3,
    representative: "My draft",
  });
  expect(rep).toHaveValue("My draft");
  expect(screen.getByLabelText(/^Address/)).toHaveValue("");
  await user.keyboard("{Enter}");
  expect(await screen.findByText("Now: Colleague")).toBeVisible();
  expect(rep).toHaveValue("My draft");
  expect(rep).toHaveAccessibleDescription("Now: Colleague");
  expect(screen.getByLabelText(/^Address/)).toHaveValue("Updated address");
  await user.click(screen.getByText("Save changes"));
  await waitFor(() =>
    expect(sent.mock.calls[1]?.[0]).toMatchObject({
      expectedRevision: 4,
      representative: "My draft",
      address: "Updated address",
    }),
  );
});
