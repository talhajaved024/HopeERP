import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { bffPost, donorSignIn, identityFixtures, signIn } from "./helpers";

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

test("a staff-added number reveals donations only after staff confirm", async ({ page, browser }) => {
  const { donorNeedsPhone: account, donorLinkTarget: target } = identityFixtures();
  const staff = await browser.newPage();
  await signIn(staff, "regular_admin");
  const gift = await bffPost(staff, "/donations", {
    donorId: target.donorId,
    donationDate: new Date().toISOString().slice(0, 10),
    amount: "40000.00",
    purpose: "Identity test well",
  }, { idempotencyKey: randomUUID() });
  expect(gift.status()).toBe(201);
  await donorSignIn(page, account.email, account.password);
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").getByLabel("Phone").fill(target.phone);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "We're confirming your record" })).toBeVisible();
  await expect(page.getByText(/Identity test well/)).toHaveCount(0);
  await staff.goto("/donors");
  await staff.getByRole("link", { name: /Portal requests/ }).click();
  await staff.getByRole("link", { name: new RegExp(target.donorCode) }).click();
  await staff.getByRole("button", { name: "Confirm", exact: true }).click();
  await staff.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(staff.getByRole("button", { name: "Confirm", exact: true })).toHaveCount(0);
  await page.reload();
  const card = page.getByRole("article").filter({ hasText: "Identity test well" });
  await expect(card.getByText("Donation received")).toBeVisible();
  await card.getByRole("link", { name: /40,000/ }).click();
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
  await expect(page.getByText(/Donation of PKR 40,000.00 received/)).toBeVisible();
  await staff.close();
});
