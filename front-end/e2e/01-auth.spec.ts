import { expect, test } from "@playwright/test";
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

  test("an administrator signs in with an authenticator code and reaches the dashboard (M2.4)", async ({ page }) => {
    await signIn(page, "regular_admin");
    await expect(page.getByRole("link", { name: "Users" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Audit log" })).toBeVisible();

    // Security headers on a real page response (build plan M7.2).
    const response = await page.goto("/dashboard");
    const headers = response!.headers();
    expect(headers["content-security-policy"]).toMatch(/default-src 'self'/);
    expect(headers["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(headers["content-security-policy"]).toMatch(/frame-ancestors 'none'/);
    expect(headers["content-security-policy"]).toMatch(/object-src 'none'/);
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("geolocation=()");
    expect(headers["x-powered-by"]).toBeUndefined();

    // The session lives in httpOnly cookies only — nothing a script could read or steal.
    const cookies = await page.context().cookies();
    for (const name of ["__Host-hope_at", "__Host-hope_rt"]) {
      const cookie = cookies.find((c) => c.name === name);
      expect(cookie, name).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
    }
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    expect(stored).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./); // no JWT anywhere in web storage
  });

  test("a viewer sees no write actions and cannot open restricted screens", async ({ page }) => {
    await signIn(page, "viewer");
    for (const name of ["Allocations", "Receipts", "Reports", "Users", "Audit log", "Import"]) {
      await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
    }
    await page.goto("/donors");
    await expect(page.getByRole("heading", { level: 1, name: "Donors" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New donor" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Export" })).toHaveCount(0);
    await page.goto("/projects");
    await expect(page.getByRole("button", { name: "New project" })).toHaveCount(0);

    for (const path of ["/admin/users", "/admin/audit", "/admin/import", "/receipts", "/allocations", "/reports"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/dashboard/);
    }
  });

  test("signed-out visitors are sent to the login screen", async ({ page }) => {
    await page.goto("/donors");
    await expect(page).toHaveURL(/\/login\?next=%2Fdonors/);
  });
});
