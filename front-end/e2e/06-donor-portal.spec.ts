import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { expectAccessible, signIn } from "./helpers";

/**
 * Donor portal: the sign-in page's Staff / Donor switch, a donor's own area, and the wall
 * between donor sessions and staff sessions. The donor account is seeded by
 * backend/scripts/e2e-api.ts (already confirmed and linked to a donor record).
 */
interface SeededDonor {
  email: string;
  password: string;
  donorId: string;
}

function donorAccount(): SeededDonor {
  const file = path.resolve(process.cwd(), "e2e/.auth/users.json");
  return (JSON.parse(readFileSync(file, "utf8")) as { donor: SeededDonor }).donor;
}

// Donation setup and announcement publishing share one Manager Operations session.
// Start it on demand so either test can also run by itself.
let manager: Page | undefined;
async function staffPage(browser: Browser): Promise<Page> {
  if (!manager) {
    manager = await (await browser.newContext()).newPage();
    await signIn(manager, "regular_admin");
  }
  return manager;
}

test.afterAll(async () => {
  await manager?.context().close();
});

async function signInAsDonor(page: Page): Promise<void> {
  const account = donorAccount();
  await page.goto("/login?as=donor");
  const form = page.getByRole("form", { name: "Donor sign in" });
  await form.getByLabel("Email or Donor ID").fill(account.email);
  await form.getByLabel("Password", { exact: true }).fill(account.password);
  await form.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/my$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Thank you");
}

test("the sign-in page turns over to the donor side and back, without loading a page", async ({ page }) => {
  await page.goto("/login");
  const staffForm = page.getByRole("form", { name: "Sign in", exact: true });
  await expect(staffForm).toBeVisible();
  await expect(page.getByRole("tab", { name: "Staff" })).toHaveAttribute("aria-selected", "true");

  let loads = 0;
  page.on("load", () => (loads += 1));
  await page.getByRole("tab", { name: "Donor" }).click();
  await expect(page).toHaveURL(/\/login\?as=donor$/);
  await expect(page.getByRole("tab", { name: "Donor" })).toHaveAttribute("aria-selected", "true");
  const donorForm = page.getByRole("form", { name: "Donor sign in" });
  await expect(donorForm).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Donor sign in");
  // The staff form is turned away: it cannot be reached with the keyboard or a click.
  await expect(page.locator('[data-face="hidden"]')).toHaveAttribute("inert", "");
  // On a wide screen the dark panel has moved to the right-hand side.
  const panel = page.locator("aside");
  await expect.poll(async () => ((await panel.boundingBox())?.x ?? 0) > 300).toBe(true);
  await expectAccessible(page, "/login?as=donor");

  await page.getByRole("tab", { name: "Staff" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(staffForm).toBeVisible();
  await expect.poll(async () => (await panel.boundingBox())?.x ?? 99).toBeLessThan(1);
  expect(loads).toBe(0);
});

test("with reduced motion the switch still works, at once", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByRole("tab", { name: "Donor" }).click();
  await expect(page.getByRole("form", { name: "Donor sign in" })).toBeVisible();
  expect(((await page.locator("aside").boundingBox())?.x ?? 0) > 300).toBe(true);
  await context.close();
});

test("a donor signs in, sees their own donations and progress, and nothing of the staff portal", async ({ browser }) => {
  // Staff record a donation for the seeded donor.
  const staff = await staffPage(browser);
  const cookies = await staff.context().cookies();
  const created = await staff.request.post("/bff/donations", {
    data: {
      donorId: donorAccount().donorId,
      donationDate: new Date().toISOString().slice(0, 10),
      amount: "80000",
      purpose: "Clean water for a village",
      payment: { method: "cash", amount: "30000", paymentDate: new Date().toISOString().slice(0, 10) },
    },
    headers: {
      origin: new URL(staff.url()).origin,
      "x-csrf-token": cookies.find((c) => c.name === "__Host-hope_csrf")?.value ?? "",
      "idempotency-key": randomUUID(),
    },
  });
  expect(created.status()).toBe(201);
  // A staff session is not a donor session.
  await staff.goto("/my");
  await expect(staff).toHaveURL(/\/login\?as=donor$/);

  const donor = await (await browser.newContext()).newPage();
  await signInAsDonor(donor);
  await expect(donor.getByText("E2E Donor")).toBeVisible();
  const card = donor.getByRole("article").filter({ hasText: "Clean water for a village" });
  await expect(card.getByRole("link", { name: /80,000/ })).toBeVisible();
  await expect(card.getByText(/30,000\.00 received/)).toBeVisible();
  await expect(card.getByText("Partial")).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await donor.emulateMedia({ colorScheme });
    await expectAccessible(donor, `/my (${colorScheme})`);
  }
  await donor.emulateMedia({ colorScheme: "light" });

  await card.getByRole("link", { name: /80,000/ }).click();
  await expect(donor).toHaveURL(/\/my\/donations\/[0-9a-f-]{36}$/);
  await expect(donor.getByRole("heading", { name: "Where your donation went" })).toBeVisible();
  await expect(donor.getByText("Not yet assigned to a project")).toBeVisible();
  await expect(donor.getByText("No receipt yet")).toBeVisible();
  await expectAccessible(donor, "/my/donations/:id");

  // Staff routes still refuse donor credentials. Their sign-in redirect now leads home.
  for (const path of ["/", "/login", "/dashboard"]) {
    await donor.goto(path);
    await expect(donor).toHaveURL(/\/my$/);
    await expect(donor.getByText("E2E Donor")).toBeVisible();
  }
  expect((await donor.request.get("/bff/donors")).status()).toBe(401);
  expect((await donor.request.get("/bff/donor-portal/donations")).status()).toBe(200);

  // Session cookies are httpOnly and separate from the staff ones.
  const donorCookies = await donor.context().cookies();
  expect(donorCookies.find((c) => c.name === "__Host-hope_dat")?.httpOnly).toBe(true);
  expect(donorCookies.some((c) => c.name === "__Host-hope_at")).toBe(false);

  await donor.goto("/my");
  await donor.getByRole("button", { name: "Sign out" }).click();
  await expect(donor).toHaveURL(/\/login\?as=donor$/);
  await donor.goto("/my");
  await expect(donor).toHaveURL(/\/login\?as=donor$/);
  await donor.context().close();
});

test("an announcement written by an administrator reaches the donor, who marks it as read", async ({ browser }) => {
  const title = `Ration drive ${Date.now()}`;
  const staff = await staffPage(browser);
  await staff.goto("/admin/announcements");
  await expect(staff.getByRole("heading", { level: 1, name: "Announcements" })).toBeVisible();
  await staff.getByRole("button", { name: "New announcement" }).click();
  const dialog = staff.getByRole("dialog");
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByLabel("Message").fill("Our ration drive starts on Monday.\nThank you for your support.");
  await expectAccessible(staff, "new announcement dialog");
  await dialog.getByRole("button", { name: "Publish to donors" }).click();
  const row = staff.getByRole("row", { name: new RegExp(title) });
  await expect(row.getByText("Shown to donors")).toBeVisible();

  const donor = await (await browser.newContext()).newPage();
  await signInAsDonor(donor);
  const news = donor.getByRole("region", { name: "News from HOPE Club" });
  await expect(news.getByRole("heading", { name: title })).toBeVisible();
  await expect(donor.getByRole("button", { name: /Announcements, \d+ unread/ })).toBeVisible();
  await expectAccessible(donor, "/my with an announcement");

  // The bell lists it too, on every donor page.
  await donor.getByRole("button", { name: /Announcements, \d+ unread/ }).click();
  await expect(donor.getByRole("dialog", { name: "Announcements" }).getByRole("heading", { name: title })).toBeVisible();
  await expectAccessible(donor, "donor announcements panel");
  await donor.keyboard.press("Escape");

  await news.getByRole("button", { name: new RegExp(`Got it: mark “${title}” as read`) }).click();
  await expect(donor.getByRole("heading", { name: title })).toHaveCount(0);
  // Read stays read after a reload, and staff see the count.
  await donor.reload();
  await expect(donor.getByRole("heading", { level: 1 })).toContainText("Thank you");
  await expect(donor.getByRole("region", { name: "News from HOPE Club" }).getByRole("heading", { name: title })).toHaveCount(0);
  await donor.context().close();

  await staff.reload();
  await expect(staff.getByRole("row", { name: new RegExp(title) }).getByRole("cell").nth(4)).toContainText("1");
  // Withdrawn: gone for donors, kept for staff.
  await staff.getByRole("button", { name: `Withdraw ${title}` }).click();
  await staff.getByRole("alertdialog").getByRole("button", { name: "Withdraw" }).click();
  await expect(row.getByText("Withdrawn", { exact: true })).toBeVisible();
});

test("registering shows what to do next, and a wrong password is refused with one message", async ({ page }) => {
  await page.goto("/login?as=donor");
  await page.getByRole("link", { name: "Create a donor account" }).click();
  await expect(page).toHaveURL(/\/donor\/register$/);
  await expectAccessible(page, "/donor/register");
  await page.getByLabel("Full name").fill("New Giver");
  await page.getByLabel("Email").fill(`new-giver-${Date.now()}@example.org`);
  await page.getByLabel("Password", { exact: true }).fill("four unrelated words here 7");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();

  await page.goto("/login?as=donor");
  const form = page.getByRole("form", { name: "Donor sign in" });
  await form.getByLabel("Email or Donor ID").fill(donorAccount().email);
  await form.getByLabel("Password", { exact: true }).fill("not the right password");
  await form.getByRole("button", { name: "Sign in" }).click();
  await expect(form.getByRole("alert")).toHaveText("Invalid email, Donor ID or password");
});
