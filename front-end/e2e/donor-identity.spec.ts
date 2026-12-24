import { expect } from "@playwright/test";
import { test } from "./test";
import { donorSignIn, identityFixtures } from "./helpers";

test("a setup code creates a password for signing in by Donor ID", async ({ page }) => {
  const {
    donorSetup,
    donorNeedsPhone: { password },
  } = identityFixtures();
  await page.goto("/login?as=donor");
  await page.getByRole("link", { name: "Set up your account" }).click();
  await expect(page).toHaveURL(/\/donor\/setup$/);
  await expect(page.getByRole("heading", { name: "Set up your donor account", exact: true })).toBeVisible();
  await page.getByLabel("Donor ID", { exact: true }).fill(donorSetup.donorCode);
  await page.getByLabel("Setup code", { exact: true }).fill(donorSetup.setupCode);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: /Welcome, E2E Code Donor/ })).toBeVisible();
  await page.getByLabel("New password", { exact: true }).fill(password);
  await page.getByLabel("Repeat password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create password" }).click();
  await expect(page).toHaveURL(/\/my$/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login\?as=donor/);
  await donorSignIn(page, donorSetup.donorCode, password);
  await expect(page.getByRole("heading", { name: /Thank you/ })).toBeVisible();
});

test("a new phone creates an active donor record", async ({ page }) => {
  const { donorNewRecord: account } = identityFixtures();
  await donorSignIn(page, account.email, account.password);
  await page.getByRole("dialog").getByLabel("Phone").fill(account.phone);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: /Thank you/ })).toBeVisible();
  await expect(page.getByText("No donations on your account yet")).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .locator("strong")
      .filter({ hasText: /^DN-\d+$/ }),
  ).toBeVisible();
});
