import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AdminUser } from "@hope/shared";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { toast } from "@/components/ui/toaster";
import { renderWithQuery } from "@/test/render";
import { NewUserSheet } from "@/features/users/components/new-user-sheet";

const endpoint = "https://portal.test/bff/admin/users";
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
});
afterAll(() => server.close());
vi.mock("@/components/ui/toaster", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const CREATED: AdminUser = {
  id: "u2",
  email: "sara@hopeclub.org",
  fullName: "Sara Ahmed",
  role: "finance",
  roleLabel: "Finance",
  assistantSince: null,
  canBeAssistant: false,
  avatarUrl: null,
  impersonable: false,
  invitation: { status: "pending", sentAt: "2026-12-16T08:00:00Z", expiresAt: "2026-12-16T09:00:00Z" },
  isActive: true,
  mfaEnrolled: false,
  lockedUntil: null,
  lastLoginAt: null,
  createdAt: "2026-11-24T08:00:00.000Z",
  updatedAt: "2026-11-24T08:00:00.000Z",
};

function setup() {
  const onOpenChange = vi.fn();
  renderWithQuery(<NewUserSheet open onOpenChange={onOpenChange} />);
  return { user: userEvent.setup({ delay: null }), onOpenChange };
}

describe("NewUserSheet", () => {
  it("validates with the shared schema before calling the API", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Send invitation" }));

    expect(await screen.findByText("Enter the user's full name")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid email address")).toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    expect(screen.getByText(/The link works for 1 hour/)).toBeVisible();
  });

  it("explains each role and flags the roles that need an authenticator", async () => {
    const { user } = setup();
    expect(screen.getAllByRole("radio")).toHaveLength(4);
    expect(screen.queryByRole("radio", { name: /Assistant Manager/ })).toBeNull();
    expect(screen.getByRole("radio", { name: /Viewer/ })).toBeChecked();
    expect(screen.queryByText(/must set up an authenticator app/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /Finance/ }));
    expect(screen.getByText(/Finance users must set up an authenticator app/)).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Manager Operations/ }));
    expect(screen.getByText(/Manager Operations users must set up an authenticator app/)).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Project manager/ }));
    expect(screen.queryByText(/must set up an authenticator app/)).not.toBeInTheDocument();
  });

  it("invites without a password, closes and names the recipient", async () => {
    const sent = vi.fn();
    server.use(
      http.post(endpoint, async ({ request }) => {
        sent(await request.json());
        return HttpResponse.json(CREATED, { status: 201 });
      }),
    );
    const { user, onOpenChange } = setup();
    await user.type(screen.getByLabelText(/^Full name/), "  Sara Ahmed ");
    await user.type(screen.getByLabelText(/^Email/), "Sara@HopeClub.org");
    await user.click(screen.getByRole("radio", { name: /Finance/ }));
    await user.click(screen.getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(sent).toHaveBeenCalledExactlyOnceWith({
      fullName: CREATED.fullName,
      email: CREATED.email,
      role: CREATED.role,
    });
    expect(toast.success).toHaveBeenCalledWith("Invitation sent to sara@hopeclub.org");
  });

  it("maps a duplicate email onto the email field", async () => {
    const message = "A user with this email already exists";
    server.use(
      http.post(endpoint, () =>
        HttpResponse.json(
          {
            type: "conflict",
            title: "Conflict",
            status: 409,
            errors: [{ path: "email", message }],
          },
          { status: 409 },
        ),
      ),
    );
    const { user, onOpenChange } = setup();
    await user.type(screen.getByLabelText(/^Full name/), CREATED.fullName);
    await user.type(screen.getByLabelText(/^Email/), CREATED.email);
    await user.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getByLabelText(/^Email/)).toHaveAccessibleDescription(message);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
