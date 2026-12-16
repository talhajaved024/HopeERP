import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { donorPost } from "@/lib/donor-client";
import { ApiError } from "@/lib/problem";
import { DonorSetupForm } from "./donor-setup-form";

vi.mock("@/lib/donor-client", () => ({ donorPost: vi.fn() }));
const post = vi.mocked(donorPost);
const refusal = new ApiError({
  type: "invalid",
  title: "Invalid",
  status: 422,
  errors: [{ path: "code", message: "Check your Donor ID and setup code" }],
});
beforeEach(() => {
  post.mockReset();
});

async function start() {
  const user = userEvent.setup({ delay: null });
  render(<DonorSetupForm />);
  await user.type(screen.getByLabelText("Donor ID"), "dn-123");
  await user.type(screen.getByLabelText("Setup code"), "abcd efgh");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  return user;
}

it("reports a refusal only on the setup code", async () => {
  post.mockRejectedValueOnce(refusal);
  await start();
  expect(screen.getByLabelText("Setup code")).toHaveAccessibleDescription("Check your Donor ID and setup code");
  expect(screen.queryByLabelText("New password")).toBeNull();
});

it("checks both passwords, sends the raw code, and returns to the code on expiry", async () => {
  post.mockResolvedValueOnce({ fullName: "Amina", expiresAt: "2026-12-20T00:00:00Z" }).mockRejectedValueOnce(refusal);
  const user = await start();
  expect(await screen.findByText("Welcome, Amina")).toBeVisible();
  const first = { donorCode: "dn-123", code: "abcd efgh" };
  expect(post).toHaveBeenCalledWith("/auth/setup/check", first);
  const password = "my long password for testing";
  await user.type(screen.getByLabelText("New password"), password);
  await user.type(screen.getByLabelText("Repeat password"), "wrong");
  const submit = screen.getByRole("button", { name: "Create password" });
  await user.click(submit);
  expect(await screen.findByText("The two passwords are not the same")).toBeVisible();
  expect(post).toHaveBeenCalledTimes(1);
  await user.clear(screen.getByLabelText("Repeat password"));
  await user.type(screen.getByLabelText("Repeat password"), password);
  await user.click(submit);
  expect(post).toHaveBeenLastCalledWith("/auth/setup", { ...first, password, confirmPassword: password });
  expect(await screen.findByLabelText("Setup code")).toHaveAccessibleDescription("Check your Donor ID and setup code");
});
