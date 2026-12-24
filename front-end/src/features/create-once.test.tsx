import { chooseOption } from "@/test/controls";
import { useState } from "react";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { SessionProvider } from "@/components/shell/session-context";
import { renderWithQuery } from "@/test/render";
import { ProjectFormSheet } from "./projects/components/project-form-sheet";
import { VendorFormSheet } from "./vendors/components/vendor-form-sheet";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const endpoint = "https://portal.test/bff/";
const server = setupServer(
  http.get(endpoint + "vendors/options", () => HttpResponse.json({ data: [] })),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function Forms({ project }: { project: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <SessionProvider
      session={{
        user: {
          id: "u",
          email: "staff@example.org",
          fullName: "Staff",
          role: "finance",
          roleLabel: "Finance",
          avatarUrl: null,
          mfa: true,
        },
        permissions: ["projects:write", "vendors:manage"],
        dataScope: "all",
      }}
    >
      <button onClick={() => setOpen(true)}>Reopen</button>
      {project ? (
        <ProjectFormSheet open={open} onOpenChange={setOpen} />
      ) : (
        <VendorFormSheet open={open} onOpenChange={setOpen} />
      )}
    </SessionProvider>
  );
}

it.each(["projects", "vendors"])(
  "reuses the %s key after a lost answer and replaces it on reopen",
  async (path) => {
    const keys: (string | null)[] = [];
    const message = "This form has already been saved with different details.";
    server.use(
      http.post(endpoint + path, ({ request }) => {
        keys.push(request.headers.get("idempotency-key"));
        if (keys.length === 1) return HttpResponse.error();
        return HttpResponse.json(
          { status: 409, title: "Conflict", detail: message, type: "idempotency-key-reused" },
          { status: 409 },
        );
      }),
    );
    const user = userEvent.setup();
    const project = path === "projects";
    renderWithQuery(<Forms project={project} />);
    async function fill() {
      if (project) await chooseOption(user, await screen.findByLabelText(/^Title/), "Water");
      else {
        await user.type(await screen.findByLabelText(/^Name/), "Ocean");
        await user.type(screen.getByLabelText(/^Phone/), "03001234567");
      }
    }
    const submit = () =>
      screen.getByRole("button", { name: project ? "Create project" : "Save vendor" });
    await fill();
    await user.click(submit());
    await waitFor(() => expect(keys).toHaveLength(1));
    await waitFor(() => expect(submit()).toBeEnabled());
    await user.type(screen.getByLabelText(project ? /^Representative/ : /^Name/), "West");
    await user.click(submit());
    expect(await screen.findByText(message)).toBeVisible();
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    await user.click(screen.getByText("Cancel"));
    await user.click(await screen.findByText("Reopen"));
    await fill();
    await user.click(submit());
    await screen.findByText(message);
    expect(keys[2]).toBeTruthy();
    expect(keys[2]).not.toBe(keys[0]);
  },
);
