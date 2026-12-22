import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { bffPost, expectAccessible, impersonate, signIn } from "./helpers";

// Both checks require the same super-admin session. Leave a sign-in free for a worker restart.
let superAdmin: Page;
test.beforeAll(async ({ browser }) => {
  superAdmin = await (await browser.newContext()).newPage();
  await signIn(superAdmin, "admin");
});

test.afterAll(async () => {
  await superAdmin.context().close();
});

const bell = (page: Page) => page.getByRole("button", { name: /^Notifications/ });

// The super admin: Manager Operations sees only its own records (migration 0043), so it is not told
// about a donor someone else added.
test("a super admin hears about new donors live, without reloading", async ({ page: finance }) => {
  const page = superAdmin;
  await signIn(finance, "finance");
  // Finance hears only about donation forms (migration 0062), not about new donors.
  await expect(finance.getByRole("button", { name: /Account menu/ })).toBeVisible();
  await expect(bell(finance)).toBeVisible();

  await bell(page).click();
  const panel = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Notifications" }) });
  await expect(panel).toBeVisible();

  const name = `Live Donor ${randomUUID().slice(0, 8)}`;
  const created = await bffPost(finance, "/donors", { fullName: name, phone: "0300 1110006" });
  expect(created.status()).toBe(201);
  const donorId = ((await created.json()) as { id: string }).id;

  // Pushed over the event stream through the portal's BFF; the list is then re-read.
  const row = panel.getByRole("button", { name: new RegExp(name) });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(row).toContainText("New donor");
  await expect(row).toContainText("by E2E finance");
  await expect(bell(page)).toHaveAccessibleName(/unread/);
  await expectAccessible(page, "notifications panel");

  await row.click();
  await expect(page).toHaveURL(new RegExp(`/donors/${donorId}`));
});

test("inside a view of another user's portal, the bell stays the super user's own", async () => {
  const page = superAdmin;
  const view = await impersonate(page, "E2E finance");
  await expect(view.getByText("Acting as E2E finance")).toBeVisible();
  // The bell shown belongs to the super user, not to the viewed Finance account.
  await bell(view).click();
  await expect(view.getByRole("heading", { name: "Notifications" })).toBeVisible();
  await view.keyboard.press("Escape");
  await view.getByRole("button", { name: "End impersonation" }).first().click();
});
