import { expect } from "@playwright/test";
import { test } from "./test";
import { loginField, signIn, user } from "./helpers";

test.describe("sign-in and access", () => {
  test("a wrong password shows the same generic message as an unknown account", async ({ page }) => {
    await page.goto("/login");
    await loginField(page, "Email").fill(user("viewer").email);
    await loginField(page, "Password").fill("definitely not the password");
    await page.getByRole("button", { name: "Sign in" }).click();
    const message = page.getByRole("form", { name: "Sign in" }).getByText(/email or password/i);
    await expect(message).toBeVisible();
    const known = await message.innerText();

    await loginField(page, "Email").fill("nobody-at-all@hopeclub.test");
    await page.getByRole("button", { name: "Sign in" }).click();
    // Wait for the second attempt to finish, then compare: the wording must not reveal which accounts exist.
    await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
    await expect(message).toHaveText(known);
    await expect(page).toHaveURL(/\/login/);
  });

  test("a viewer sees no write actions and cannot open restricted screens", async ({ page }) => {
    await signIn(page, "viewer");
    for (const name of ["Donor submissions", "Vendors", "New vendor", "Allocations", "Receipts", "Reports", "Users", "Audit log", "Import"]) {
      await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
    }
    await page.goto("/donors");
    await expect(page.getByRole("heading", { level: 1, name: "Donors" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New donor" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Export" })).toHaveCount(0);
    await page.goto("/projects");
    await expect(page.getByRole("button", { name: "New project" })).toHaveCount(0);

    for (const path of ["/donations/submissions", "/donations/submissions/10000000-0000-4000-8000-000000000001", "/vendors", "/vendors/10000000-0000-4000-8000-000000000001", "/admin/users", "/admin/audit", "/admin/import", "/receipts", "/allocations", "/reports"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/dashboard/);
    }
  });

  test("signed-out visitors are sent to the login screen", async ({ page }) => {
    await page.goto("/donors");
    await expect(page).toHaveURL(/\/login\?next=%2Fdonors/);
  });
});
