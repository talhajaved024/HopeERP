import { expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { test } from "./test";
import { PACE, chooseOption, expectAccessible, impersonate, openUserMenu, signIn, type Role } from "./helpers";

async function expectRoleOption(page: Page, name: string, count: 0 | 1) {
  await page.getByRole("combobox", { name: "Filter by role" }).click();
  const list = page.getByRole("listbox");
  await expect(list.getByRole("option", { name: "All roles" })).toBeVisible();
  await expect(list.getByRole("option", { name })).toHaveCount(count);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
}

async function signedInOwner(browser: Browser, baseURL: string | undefined, role: Role) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await signIn(page, role);
  return { context, page };
}

/**
 * Inside a view every link loads a full page, whose server-rendered buttons and shortcuts are visible
 * before they work. The bell's first request on the new page shows that the shell is listening.
 */
const shellReady = (view: Page, path: string) =>
  view.waitForResponse((r) => r.url().includes("/bff/notifications?") && new URL(view.url()).pathname.endsWith(path));

async function checkAccessScreen(page: Page, label: string, info: TestInfo) {
  const size = page.viewportSize();
  try {
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 800 });
        await expectAccessible(page, `${label} ${theme} ${width}`);
        if (label === "roles" && width === 360) {
          const shared = page.getByRole("combobox", { name: "Records Project manager sees" });
          const role = page.getByText("Project manager", { exact: true });
          const [control, heading] = await Promise.all([shared.boundingBox(), role.boundingBox()]);
          expect(control!.y).toBeGreaterThan(heading!.y + heading!.height);
          expect(control!.x + control!.width).toBeLessThanOrEqual(width);
        }
        if (process.env.ACCESS_SCREENSHOTS) {
          await page.screenshot({ path: info.outputPath(`${label}-${theme}-${width}.png`), fullPage: true });
        }
      }
    }
  } finally {
    if (size) await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: null });
  }
}

// Reuse the two administrators' sessions across the access checks.
let superAdmin: Page;
let manager: Page;
test.beforeAll(async ({ browser }) => {
  superAdmin = await (await browser.newContext()).newPage();
  await signIn(superAdmin, "admin");
  manager = await (await browser.newContext()).newPage();
  await signIn(manager, "regular_admin");
});
test.afterAll(async () => {
  await Promise.all([superAdmin.context().close(), manager?.context().close()]);
});

test("a super user acts in another user's full portal in an independent tab", async ({ browser, baseURL }) => {
  const page = superAdmin;
  const owner = await signedInOwner(browser, baseURL, "finance");
  try {
    // The super admin sees everyone, can act as other administrators, and can grant the role.
    await page.goto("/admin/users");
    await expect(page.getByRole("button", { name: "Actions for E2E regular admin", exact: true })).toBeVisible();
    await expectRoleOption(page, "Super admin", 1);
    const view = await impersonate(page, "E2E finance");
    await expect(view.getByText("Acting as E2E finance")).toBeVisible();

    // The whole portal frame of the viewed user: sidebar, search, account menu.
    const sidebar = view.getByRole("navigation", { name: "Main" });
    await expect(sidebar.getByRole("link", { name: "Receipts" })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Users" })).toHaveCount(0);
    await expect(view.getByRole("button", { name: /Jump to/ })).toBeVisible();
    await expect(view.getByRole("link", { name: /New donor/ })).toBeVisible();

    const donorsReady = shellReady(view, "/donors");
    await sidebar.getByRole("link", { name: "Donors", exact: true }).click();
    await expect(view).toHaveURL(/\/view-as\/[\w-]+\/donors$/);
    await expect(sidebar.getByRole("link", { name: "Donors", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(view.getByRole("button", { name: "New donor" }).first()).toBeVisible();

    await donorsReady;
    const paymentsReady = shellReady(view, "/payments");
    await view.keyboard.press("g");
    await view.keyboard.press("p");
    await expect(view).toHaveURL(/\/view-as\/[\w-]+\/payments$/);

    await paymentsReady;
    await view.getByRole("button", { name: "Account menu for E2E finance" }).click();
    await expect(view.getByRole("menuitem", { name: "Sign out" })).toHaveCount(0);
    await view.getByRole("menuitem", { name: "End impersonation" }).click();
    await expect(view).toHaveURL(/\/view-as\/ended$/);

    await page.reload();
    await expect(page.getByRole("heading", { name: "Users", exact: true })).toBeVisible();
    await owner.page.reload();
    await expect(owner.page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
    await expect(owner.page.getByText(/Acting as|Viewing as/)).toHaveCount(0);
  } finally {
    await owner.context.close();
  }
});

/** A super admin sets, on Admin → Roles, which records Manager Operations sees. */
async function setManagerScope(scope: "all" | "role" | "own") {
  await superAdmin.goto("/admin/roles");
  const select = superAdmin.getByRole("combobox", { name: "Records Manager Operations sees" });
  if ((await select.getAttribute("value")) === scope) return;
  await chooseOption(select, scope);
  const confirmation = superAdmin.getByRole("alertdialog");
  const labels = { all: "Show all records", role: "Share within the role", own: "Show own records only" };
  await confirmation.getByRole("button", { name: labels[scope] }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(select).toHaveAttribute("value", scope);
}

test("Manager Operations can view a portal read only by default and loses access under both narrower scopes", async ({}, info) => {
  const page = manager;
  await page.goto("/admin/users");
  await expect(page.getByRole("button", { name: "Actions for E2E finance", exact: true })).toBeVisible();
  // The super admin does not exist for anyone else: no row, and no such role to filter by.
  await expect(page.getByRole("button", { name: "Actions for E2E admin", exact: true })).toHaveCount(0);
  await expectRoleOption(page, "Super admin", 0);
  // Security monitoring and roles are for super admins only.
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Anomalies" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Roles" })).toHaveCount(0);

  await viewFinanceReadOnly(page);
  await superAdmin.goto("/admin/roles");
  await expect(superAdmin.getByRole("combobox", { name: "Records Project manager sees" })).toHaveAttribute("value", "role");
  await expect(superAdmin.getByRole("combobox", { name: "Records Manager Operations sees" })).toHaveAttribute("value", "all");
  await checkAccessScreen(superAdmin, "roles", info);
  try {
    for (const scope of ["role", "own"] as const) {
      await setManagerScope(scope);
      await page.reload();
      await openUserMenu(page, "E2E finance");
      await expect(page.getByRole("menuitem", { name: "Impersonate", exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
  } finally {
    await setManagerScope("all");
  }
});

test("Manager Operations appoints an assistant who can manage settings but not staff, then ends the appointment", async ({ page }, info) => {
  test.setTimeout(150_000 * PACE);
  await manager.goto("/admin/users");
  const row = manager.getByRole("row").filter({ hasText: "E2E viewer" });
  const badge = row.getByText("Assistant Manager", { exact: true });
  await openUserMenu(manager, "E2E viewer");
  await manager.getByRole("menuitem", { name: "Appoint as Assistant Manager" }).click();
  const dialog = manager.getByRole("alertdialog");
  await expect(dialog).toHaveAccessibleName("Make E2E viewer an Assistant Manager?");
  await expect(dialog).toContainText("They keep their own role, Viewer");
  await checkAccessScreen(manager, "appoint", info);
  await dialog.getByRole("button", { name: "Appoint" }).click();
  await expect(badge).toBeVisible();
  await expect(row.getByText("Viewer", { exact: true })).toBeVisible();
  await expectRoleOption(manager, "Assistant Manager", 0);
  try {
    await expect(manager.getByText("Assistant Manager appointed")).toBeVisible();
    await expectAccessible(manager, "Assistant Manager badge and success notification");
    await signIn(page, "viewer");
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const name of ["Vendors", "Lookups", "Import", "Audit log", "Announcements"]) {
      await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await expect(nav.getByRole("link", { name: "Users" })).toHaveCount(0);
    for (const name of ["Lookups", "Import"]) {
      await nav.getByRole("link", { name, exact: true }).click();
      await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    }
    await page.goto("/admin/users");
    await expect(page).toHaveURL(/\/dashboard$/);
  } finally {
    await expect(manager.getByText("Assistant Manager appointed")).toBeHidden();
    await openUserMenu(manager, "E2E viewer");
    await manager.getByRole("menuitem", { name: "Remove as Assistant Manager" }).click();
    await expect(dialog).toHaveAccessibleName("Remove E2E viewer as Assistant Manager?");
    await checkAccessScreen(manager, "remove", info);
    await dialog.getByRole("button", { name: "Remove" }).click();
    await expect(dialog).toBeHidden();
    await expect(badge).toHaveCount(0);
    await expect(row.getByText("Viewer", { exact: true })).toBeVisible();
  }
});

async function viewFinanceReadOnly(page: Page) {
  const view = await impersonate(page, "E2E finance");
  await expect(view.getByText("Viewing as E2E finance · Read only")).toBeVisible();
  const sidebar = view.getByRole("navigation", { name: "Main" });
  await expect(sidebar.getByRole("link", { name: "Receipts" })).toBeVisible();
  await expect(view.getByRole("link", { name: /New donor/ })).toHaveCount(0);

  await sidebar.getByRole("link", { name: "Donors", exact: true }).click();
  await expect(view).toHaveURL(/\/view-as\/[\w-]+\/donors$/);
  await expect(view.getByRole("heading", { name: "Donors", exact: true })).toBeVisible();
  await expect(view.getByRole("button", { name: "New donor" })).toHaveCount(0);

  const receiptsReady = shellReady(view, "/receipts");
  await sidebar.getByRole("link", { name: "Receipts", exact: true }).click();
  await expect(view.getByRole("heading", { name: "Receipts", exact: true })).toBeVisible();
  await expect(view.getByRole("button", { name: "Issue receipt" })).toHaveCount(0);

  await receiptsReady;
  await view.getByRole("button", { name: "End impersonation" }).click();
  await expect(view).toHaveURL(/\/view-as\/ended$/);
}
