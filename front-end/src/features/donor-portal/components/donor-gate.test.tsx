import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { DonorSession } from "@hope/shared";
import { donorPost } from "@/lib/donor-client";
import { ApiError } from "@/lib/problem";

import { donorData, donorFormData } from "@/lib/donor-auth";
import { DonorGate } from "./donor-gate";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-client", () => ({ apiFetch }));
vi.mock("@/lib/donor-client", () => ({ donorPost: vi.fn() }));
const session: DonorSession = {
  accountId: "a",
  state: "needs_phone",
  donorId: null,
  donorCode: null,
  fullName: "Ali",
  email: null,
  google: true,
  hasPassword: false,
  linkRequest: null,
};
const pending: DonorSession = { ...session, state: "pending_confirmation" };
const active: DonorSession = { ...session, state: "active", donorId: "d", donorCode: "DN-000001" };
const announcements = { data: [], unreadCount: 0 };
beforeEach(() => {
  vi.resetAllMocks();
});

it.each([session, pending])("does not fetch even a deep-linked donation in $state", async (donor) => {
  vi.mocked(apiFetch).mockResolvedValueOnce(donor);
  expect(await donorData("/donations/d")).toEqual({ donor, data: null });
  expect(apiFetch).toHaveBeenCalledTimes(1);
});
it.each([session, pending])("does not request form choices or submissions in $state", async (donor) => {
  apiFetch.mockResolvedValue(donor);
  for (const path of ["/donation-form", "/submissions"] as const) {
    expect(await donorFormData(path)).toMatchObject({ donor, data: null });
  }
  expect(apiFetch.mock.calls).toEqual([["/donor-portal/me"], ["/donor-portal/me"]]);
});
it("keeps the active donor and retry delay when the submissions read is rate limited", async () => {
  apiFetch.mockResolvedValue(active).mockResolvedValueOnce(active).mockRejectedValueOnce(
    new ApiError({ status: 429, type: "rate-limited", title: "Busy", requestId: "req1" }, 12),
  );
  expect(await donorFormData("/submissions")).toEqual({
    donor: active,
    data: null,
    retryAfter: 12,
    requestId: "req1",
  });
});
it("loads active donations and rechecks the session after a lost link", async () => {
  vi.mocked(apiFetch)
    .mockResolvedValueOnce(active)
    .mockResolvedValueOnce(["gift"])
    .mockResolvedValueOnce(active)
    .mockRejectedValueOnce(new ApiError({ status: 403, type: "donor-not-linked", title: "Unlinked" }))
    .mockResolvedValueOnce(session);
  expect((await donorData("/donations")).data).toEqual(["gift"]);
  expect(await donorData("/donations")).toEqual({ donor: session, data: null });
  expect(apiFetch).toHaveBeenLastCalledWith(
    "/donor-portal/me",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
});
it.each(["link-request-pending", "phone-already-set", "record-has-account", "link-rejected", "phone-shared", "validation-failed"])(
  "keeps %s on the phone field",
  async (type) => {
    vi.mocked(donorPost).mockRejectedValueOnce(
      new ApiError({
        status: type === "validation-failed" ? 422 : 409,
        type,
        title: "Conflict",
        errors: [{ path: "phone", message: "Phone refused" }],
      }),
    );
    const user = userEvent.setup();
    render(<DonorGate donor={session} announcements={announcements} />);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Add your phone number");
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
    const phone = screen.getByLabelText(/Phone/);
    await user.type(phone, "0300 1234567");
    await user.click(screen.getByText("Continue"));
    expect(phone).toHaveAccessibleDescription("Phone refused");
  },
);
it("shows rejection notes, waits for staff, then allows a different number", async () => {
  vi.mocked(donorPost).mockResolvedValueOnce(pending).mockResolvedValueOnce(session);
  const user = userEvent.setup();
  render(
    <DonorGate
      donor={{
        ...session,
        linkRequest: { status: "rejected", createdAt: "", decidedAt: null, note: "Call our office" },
      }}
      announcements={announcements}
    />,
  );
  expect(screen.getByText("Call our office")).toBeVisible();
  await user.type(screen.getByLabelText(/Phone/), "0300 1234567");
  await user.click(screen.getByText("Continue"));
  expect(await screen.findByText("We're confirming your record")).toBeVisible();
  await user.click(screen.getByText("Use a different number"));
  expect(donorPost).toHaveBeenLastCalledWith("/me/link-request/cancel", undefined);
  expect(await screen.findByLabelText(/Phone/)).toHaveValue("");
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("shows a rate limit, then refreshes the server pages after linking", async () => {
  vi.mocked(donorPost)
    .mockRejectedValueOnce(new ApiError({ status: 429, title: "Busy", type: "rate-limited" }, 30))
    .mockResolvedValueOnce(active);
  const user = userEvent.setup();
  render(<DonorGate donor={session} announcements={announcements} />);
  await user.type(screen.getByLabelText(/Phone/), "0300 1234567");
  await user.click(screen.getByText("Continue"));
  expect(await screen.findByText(/try again in 30 seconds/)).toBeVisible();
  await user.click(screen.getByText("Continue"));
  expect(donorPost).toHaveBeenLastCalledWith("/me/phone", { phone: "0300 1234567" });
  expect(refresh).toHaveBeenCalledOnce();
});
