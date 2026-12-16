import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { finishMfaSetup, openUserMenu, signIn } from "./helpers";
import { invitationPath } from "./invitation";

test.use({ trace: "off" });

test("Manager Operations invites a colleague who sets a password and enrolls without signing in again", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const email = `staff-${randomUUID()}@hopeclub.test`;
  const name = "Invited Colleague";
  await signIn(page, "regular_admin");
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Invite user" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.locator('input[type="password"]')).toHaveCount(0);
  await sheet.getByLabel("Full name").fill(name);
  await sheet.getByLabel("Email").fill(email);
  await sheet.getByRole("radio", { name: /^Finance/ }).check();
  await sheet.getByRole("button", { name: "Send invitation" }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole("searchbox", { name: "Search users" }).fill(email);
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === email);
  await expect(page.getByRole("navigation", { name: "User pages" }).getByText("Showing user 1", { exact: true })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: email });
  await expect(row.getByText("Invited", { exact: true })).toBeVisible();
  const original = await invitationPath(email);
  await openUserMenu(page, name);
  await page.getByRole("menuitem", { name: "Resend invitation" }).click();
  const replacement = await invitationPath(email, original);

  const context = await browser.newContext();
  try {
    const colleague = await context.newPage();
    await colleague.goto(original);
    await expect(colleague.getByRole("heading", { name: "This invitation link has expired" })).toBeVisible();
    await colleague.goto(replacement);
    await expect(colleague.getByRole("heading", { name: "Welcome, " + name })).toBeVisible();
    const password = randomUUID() + "Aa!";
    await colleague.getByLabel("Password", { exact: true }).fill(password);
    await colleague.getByLabel("Repeat password", { exact: true }).fill(password);
    await colleague.getByRole("button", { name: "Set password and continue" }).click();
    await expect(colleague).toHaveURL(/\/mfa$/);
    await finishMfaSetup(colleague);

    await page.goto("/admin/users?q=" + encodeURIComponent(email));
    await openUserMenu(page, name);
    await page.getByRole("menuitem", { name: "Reset password" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Send a password reset email?" });
    await expect(confirm.locator("input")).toHaveCount(0);
    await confirm.getByRole("button", { name: "Send email" }).click();
    await expect(page.getByText("Password reset email sent to " + email)).toBeVisible();
  } finally {
    await context.close();
  }
});
