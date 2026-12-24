import { chooseOption, openChoices } from "@/test/controls";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { MeResponse } from "@hope/shared";
import { LookupsProvider } from "@/components/shell/lookups-context";
import { SessionProvider } from "@/components/shell/session-context";
import { TEST_LOOKUPS } from "@/test/lookups";
import { renderWithQuery } from "@/test/render";
import { NewDonationSheet } from "./new-donation-sheet";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const api = "https://portal.test/bff";
const empty = { data: [], nextCursor: null };
const server = setupServer(
  http.get(api + "/donations", () => HttpResponse.json(empty)),
  http.get(api + "/campaigns", () => HttpResponse.json(empty)),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const lookups = {
  ...TEST_LOOKUPS,
  projectNames: [...TEST_LOOKUPS.projectNames, { code: "aid", label: "Aid" }],
  projectTypes: [
    ...TEST_LOOKUPS.projectTypes,
    { code: "food", label: "Food", projectCode: "aid", serialSeries: null },
    { code: "med", label: "Medicine", projectCode: "aid", serialSeries: null },
  ],
};
const donor = {
  id: "10000000-0000-4000-8000-000000000002",
  fullName: "Ali",
  donorCode: "DN-1",
  phone: null,
  email: null,
  country: null,
  city: null,
  gender: null,
  notes: null,
  mine: true,
  createdAt: "",
  updatedAt: "",
};
const project = {
  id: "10000000-0000-4000-8000-000000000001",
  projectCode: "FH00184-026",
  currency: "PKR",
  title: "Water",
  projectType: "Water Bottles",
  deploymentArea: "North",
  fundingGap: "200.00",
};
const name = () => screen.getByRole("combobox", { name: /^Project\s*Optional/ });
const type = () => screen.getByRole("combobox", { name: /^Project Type/ });
const picker = () => screen.getByRole("combobox", { name: /Which project/ });
const next = () => screen.getByRole("button", { name: "Continue" });
const save = () => screen.getByRole("button", { name: "Save donation" });

async function show(allocate = true) {
  const user = userEvent.setup();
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
    permissions: allocate
      ? ["donations:write", "allocations:write", "projects:read"]
      : ["donations:write"],
    dataScope: "all",
  };
  const sent = vi.fn();
  server.use(
    http.post(api + "/donations", async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json({
        amount: "125.00",
        currency: "PKR",
        recordNo: 42,
        donorName: "Ali",
      });
    }),
  );
  renderWithQuery(
    <SessionProvider session={session}>
      <LookupsProvider lookups={lookups}>
        <NewDonationSheet open donor={donor} onOpenChange={vi.fn()} />
      </LookupsProvider>
    </SessionProvider>,
  );
  await user.type(screen.getByLabelText(/^Amount/), "125");
  return { user, sent };
}

it("requires one of the chosen name's types, resets dependent fields and saves a typeless project", async () => {
  server.use(
    http.get(api + "/projects", ({ request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.get("title") === "Water"
          ? { ...empty, data: [project] }
          : empty,
      ),
    ),
  );
  const { user, sent } = await show();
  expect(type()).toBeDisabled();
  await chooseOption(user, name(), "water");
  expect(type()).toHaveValue("water_bottles");
  expect(picker()).toHaveTextContent("Decide later");
  await user.click(picker());
  await user.click(await screen.findByRole("option", { name: /FH00184/ }));
  await chooseOption(user, name(), "aid");
  expect(type()).toHaveValue("");
  expect(
    (await openChoices(user, type()))
      .map((o) => o.textContent),
  ).toEqual(["Choose a type…", "Food", "Medicine"]);
  await user.keyboard("{Escape}");
  expect(screen.queryByText(project.projectCode)).toBeNull();
  await user.click(next());
  expect(await screen.findByText("Choose a project type")).toBeVisible();
  expect(type()).toHaveFocus();
  await chooseOption(user, type(), "food");
  expect(
    await screen.findByText("No open Aid, Food project yet. You can attach the donation later."),
  ).toBeVisible();
  expect(picker()).toHaveTextContent("Decide later");
  await chooseOption(user, name(), "gaza");
  expect(type()).toBeDisabled();
  expect(type()).toHaveTextContent("This project has no types");
  await user.click(next());
  await user.click(next());
  await user.click(save());
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
  expect(sent.mock.calls[0]![0]).toMatchObject({ projectNameCode: "gaza" });
  expect(sent.mock.calls[0]![0]).not.toHaveProperty("projectTypeCode");
  expect(sent.mock.calls[0]![0]).not.toHaveProperty("projectId");
});

it("pages and searches matching open projects on the server and hides other currencies", async () => {
  const requests: Record<string, string>[] = [];
  server.use(
    http.get(api + "/projects", ({ request }) => {
      const params = Object.fromEntries(new URL(request.url).searchParams);
      requests.push(params);
      if (params.cursor || params.search) return HttpResponse.json({ ...empty, data: [project] });
      return HttpResponse.json({
        data: [{ ...project, projectCode: "Other", currency: "USD" }],
        nextCursor: "more",
      });
    }),
  );
  const { user } = await show();
  await chooseOption(user, name(), "water");
  await user.click(picker());
  await user.click(await screen.findByRole("button", { name: "Load more projects" }));
  expect(await screen.findByRole("option", { name: /FH00184.*North.*200.00/ })).toBeVisible();
  expect(screen.queryByText("Other")).toBeNull();
  await user.type(screen.getByPlaceholderText("Search by serial"), "FH00");
  await waitFor(() => expect(requests).toHaveLength(3));
  const filters = { title: "Water", type: "Water Bottles", open: "true" };
  expect(requests[0]).toMatchObject(filters);
  expect(requests[1]).toMatchObject({ ...filters, cursor: "more" });
  expect(requests[2]).toMatchObject({ ...filters, search: "FH00" });
  expect(requests[2]).not.toHaveProperty("cursor");
  await user.click(await screen.findByRole("option", { name: /FH00184/ }));
  await user.clear(screen.getByLabelText(/^Currency/));
  expect(picker()).toHaveTextContent("Decide later");
});

it("records both codes without requesting projects when allocation is not allowed", async () => {
  const { user, sent } = await show(false);
  await chooseOption(user, name(), "water");
  expect(type()).toHaveValue("water_bottles");
  expect(screen.queryByText("Which project")).toBeNull();
  await user.click(next());
  await user.click(next());
  expect(screen.getByText("Decide later")).toBeVisible();
  await user.click(save());
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
  expect(sent.mock.calls[0]![0]).toMatchObject({
    projectNameCode: "water",
    projectTypeCode: "water_bottles",
  });
  expect(sent.mock.calls[0]![0]).not.toHaveProperty("projectId");
});

it("returns to Donation with all three server errors on their fields and keeps the draft", async () => {
  const { user } = await show();
  server.use(
    http.get(api + "/projects", () => HttpResponse.json({ ...empty, data: [project] })),
    http.post(api + "/donations", () =>
      HttpResponse.json(
        {
          status: 422,
          title: "Invalid",
          type: "validation-failed",
          errors: [
            { path: "projectNameCode", message: "Name changed" },
            { path: "projectTypeCode", message: "Type moved" },
            { path: "projectId", message: "Project closed" },
          ],
        },
        { status: 422 },
      ),
    ),
  );
  await chooseOption(user, name(), "water");
  await user.click(picker());
  await user.click(await screen.findByRole("option", { name: /FH00184/ }));
  await user.type(screen.getByLabelText(/^Notes/), "Keep this");
  await user.click(next());
  await user.click(next());
  await user.click(save());
  await screen.findByText("Project closed");
  expect(name()).toHaveAccessibleDescription("Name changed");
  expect(type()).toHaveAccessibleDescription("Type moved");
  expect(picker()).toHaveAccessibleDescription("Project closed");
  expect(picker()).toHaveTextContent(project.projectCode);
  expect(screen.getByLabelText(/^Notes/)).toHaveValue("Keep this");
  expect(screen.getByLabelText(/^Amount/)).toHaveValue("125");
});

it("checks the donation first and sends exactly the reviewed draft once on confirmation", async () => {
  const { user } = await show(false);
  const requests: Request[] = [];
  server.use(
    http.post(api + "/donations", ({ request }) => {
      requests.push(request.clone());
      return requests.length === 1
        ? HttpResponse.json(
            {
              status: 409,
              type: "possible-duplicate",
              title: "Duplicate",
              detail: "Check Record No 42.",
            },
            { status: 409 },
          )
        : HttpResponse.json({ recordNo: 43, donorName: "Ali", amount: "125.00", currency: "PKR" });
    }),
  );
  await chooseOption(user, name(), "water");
  await user.type(screen.getByLabelText(/^Notes/), "Keep this");
  await user.click(next());
  await user.click(next());
  await user.click(save());
  expect(await screen.findByRole("alertdialog")).toHaveAccessibleDescription("Check Record No 42.");
  expect(screen.getByText("Go back")).toHaveFocus();
  await user.tab();
  expect(screen.getByText("Save anyway")).toHaveFocus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(requests).toHaveLength(2));
  const key = requests[0]!.headers.get("idempotency-key");
  expect(key).toBeTruthy();
  expect(requests[1]!.headers.get("idempotency-key")).toBe(key);
  const confirmed = await requests[1]!.json();
  expect(confirmed).toMatchObject({ notes: "Keep this", projectNameCode: "water" });
  expect(confirmed).not.toHaveProperty("warnIfDuplicate");
  expect(await requests[0]!.json()).toEqual({ ...confirmed, warnIfDuplicate: true });
});
