import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Donor } from "@hope/shared";
import { ApiError } from "@/lib/problem";
import { renderWithQuery } from "@/test/render";
import { DonorFormSheet } from "@/features/donors/components/donor-form-sheet";

const create = vi.fn<(body: Record<string, unknown>) => Promise<Donor>>();
const update = vi.fn<(body: Record<string, unknown>) => Promise<Donor>>();
vi.mock("@/features/donors/hooks/use-donors", () => ({
  useCreateDonor: () => ({ mutateAsync: create }),
  useUpdateDonor: () => ({ mutateAsync: update }),
}));

const donor = (overrides: Partial<Donor> = {}): Donor => ({
  id: "d1",
  donorCode: "DN-000001",
  fullName: "Ali Khan",
  gender: null,
  email: null,
  phone: null,
  city: null,
  country: null,
  notes: null,
  mine: true,
  createdAt: "2026-12-01T08:00:00.000Z",
  updatedAt: "2026-12-01T08:00:00.000Z",
  ...overrides,
});

beforeEach(() => {
  create.mockReset();
  update.mockReset();
});

describe("donor form: phone number is required", () => {
  it("a new donor cannot be saved without a phone number", async () => {
    const user = userEvent.setup();
    create.mockResolvedValue(donor({ phone: "+92 300 1234567" }));
    renderWithQuery(<DonorFormSheet open onOpenChange={() => {}} />);

    await user.type(screen.getByLabelText(/Full name/), "Ali Khan");
    await user.click(screen.getByRole("button", { name: "Create donor" }));
    expect(await screen.findByText("Enter the donor's phone number")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Phone/), "+92 300 1234567");
    await user.click(screen.getByRole("button", { name: "Create donor" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]?.[0]).toMatchObject({ fullName: "Ali Khan", phone: "+92 300 1234567" });
  });

  it.each([true, false])("shows duplicate phone on the field (editing %s)", async editing => {
    const message = "This phone number is already on donor DN-000007 (Name)";
    (editing ? update : create).mockRejectedValue(new ApiError({ status: 409, type: "conflict", title: "Conflict", errors: [{ path: "phone", message }] }));
    renderWithQuery(<DonorFormSheet open onOpenChange={() => {}} donor={editing ? donor() : undefined} />);
    const user = userEvent.setup();
    if (!editing) await user.type(screen.getByLabelText(/Full name/), "Ali Khan");
    await user.type(screen.getByLabelText(/Phone/), "+92 300 1234567");
    await user.click(screen.getByRole("button", { name: editing ? /Save/ : /Create donor/ }));
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getByLabelText(/Phone/)).toHaveAccessibleDescription(message);
  });

  it("editing a donor recorded without a phone number asks for one", async () => {
    const user = userEvent.setup();
    update.mockResolvedValue(donor({ city: "Multan", phone: "+92 300 7654321" }));
    renderWithQuery(<DonorFormSheet open onOpenChange={() => {}} donor={donor()} />);

    await user.type(screen.getByLabelText(/City/), "Multan");
    await user.click(screen.getByRole("button", { name: /Save/ }));
    expect(await screen.findByText("Enter the donor's phone number")).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Phone/), "+92 300 7654321");
    await user.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[0]).toMatchObject({ city: "Multan", phone: "+92 300 7654321" });
  });
});
