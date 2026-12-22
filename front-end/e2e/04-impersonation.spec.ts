import { expect, test, type Browser, type Page } from "@playwright/test";
import { impersonate, openUserMenu, signIn, type Role } from "./helpers";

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

// Keep a single super-admin session for the view and both scope changes.
let superAdmin: Page;
test.beforeAll(async ({ browser }) => {
  superAdmin = await (await browser.newContext()).newPage();
  await signIn(superAdmin, "admin");
});
test.afterAll(async () => {
  await superAdmin.context().close();
});

test("a super user acts in another user's full portal in an independent tab", async ({ browser, baseURL }) => {
  const page = superAdmin;
  const owner = await signedInOwner(browser, baseURL, "finance");
  try {
    // The super admin sees everyone, can act as other administrators, and can grant the role.
    await page.goto("/admin/users");
    await expect(page.getByRole("button", { name: "Actions for E2E regular admin", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: "Super admin" })).toHaveCount(1);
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
async function setManagerScope(scope: "All records" | "Own records") {
  await superAdmin.goto("/admin/roles");
  const select = superAdmin.getByRole("combobox", { name: "Records Manager Operations sees" });
  if ((await select.inputValue()) === (scope === "All records" ? "all" : "own")) return;
  await select.selectOption({ label: scope });
  const confirmation = superAdmin.getByRole("alertdialog");
  await confirmation.getByRole("button", { name: scope === "All records" ? "Show all records" : "Show own records only" }).click();
  await expect(confirmation).toHaveCount(0);
}

test("Manager Operations views a non-administrator's full portal, read only, once its role sees all records", async ({ page }) => {
  await signIn(page, "regular_admin");
  await page.goto("/admin/users");
  await expect(page.getByRole("button", { name: "Actions for E2E finance", exact: true })).toBeVisible();
  // The super admin does not exist for anyone else: no row, and no such role to filter by.
  await expect(page.getByRole("button", { name: "Actions for E2E admin", exact: true })).toHaveCount(0);
  await expect(page.getByRole("option", { name: "Super admin" })).toHaveCount(0);
  // Security monitoring and roles are for super admins only.
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Anomalies" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Roles" })).toHaveCount(0);

  // Seeing only its own records (the default), Manager Operations cannot open anyone's portal.
  await openUserMenu(page, "E2E finance");
  await expect(page.getByRole("menuitem", { name: "Impersonate", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  try {
    await setManagerScope("All records");
    await page.reload();
    await viewFinanceReadOnly(page);
  } finally {
    await setManagerScope("Own records");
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
