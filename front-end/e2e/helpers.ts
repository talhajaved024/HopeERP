import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Locator } from "@playwright/test";
import { generate } from "otplib";

/** Every wait is this many times longer on GitHub's slower machines. Keep equal to PACE in playwright.config.ts. */
export const PACE = process.env.CI ? 3 : 1;

/** `admin` is the designated super user; `regular_admin` is an administrator who is not. */
export type Role = "admin" | "finance" | "project_manager" | "viewer" | "regular_admin";

interface SeededUser {
  email: string;
  password: string;
  totpSecret?: string;
}

export function vendorAccounts() {
  const file = path.resolve(process.cwd(), "e2e/.auth/users.json");
  return JSON.parse(readFileSync(file, "utf8")) as {
    vendor: { vendorId: string; vendorCode: string; password: string; projectId: string };
    vendorSetup: { vendorId: string; vendorCode: string; setupCode: string };
  };
}

interface SeededDonor {
  email: string;
  password: string;
  donorId: string;
}

export function donorAccount(): SeededDonor {
  const file = path.resolve(process.cwd(), "e2e/.auth/users.json");
  return (JSON.parse(readFileSync(file, "utf8")) as { donor: SeededDonor }).donor;
}

/** Written by backend/scripts/e2e-api.ts when the disposable API starts. */
export function user(role: Role): SeededUser {
  // Playwright runs from the front-end workspace.
  const file = path.resolve(process.cwd(), "e2e/.auth/users.json");
  const all = JSON.parse(readFileSync(file, "utf8")) as Record<Role, SeededUser>;
  return all[role];
}

/**
 * Time step (30 s) of the last code used per secret. Kept in a file because Playwright loads this
 * module afresh for each spec file, and the API accepts each step once per user (RFC 6238 §5.2).
 */
const STEPS_FILE = path.resolve(process.cwd(), "e2e/.auth/totp-steps.json");

/** Keep equal to TOTP_STEP_SECONDS and TOTP_TOLERANCE_SECONDS in packages/shared/src/constants.ts. */
const STEP_SECONDS = 30;
const TOLERANCE_SECONDS = 15;
const STEP_MS = STEP_SECONDS * 1000;

function usedSteps(): Record<string, number> {
  try {
    return JSON.parse(readFileSync(STEPS_FILE, "utf8")) as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * A code the API will accept: a fresh time step for this secret, as an authenticator app would
 * show. The API accepts the next step's code TOLERANCE_SECONDS before that step begins, so a
 * second sign-in within the same step uses the next step's code once the clock is that close to
 * it; until then it waits.
 */
async function totp(secret: string): Promise<string> {
  const now = Math.floor(Date.now() / STEP_MS);
  const steps = usedSteps();
  const step = Math.max(now, (steps[secret] ?? -1) + 1);
  // Reserved before waiting, so another spec file never gets the same step.
  writeFileSync(STEPS_FILE, JSON.stringify({ ...steps, [secret]: step }));
  // One second inside the window, so the request still lands in it on a slow machine.
  const usableFrom = step * STEP_MS - (TOLERANCE_SECONDS - 1) * 1000;
  const wait = usableFrom - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  return generate({ secret, epoch: step * STEP_SECONDS });
}

/** Both sides of the card have password fields. Only the staff form is named "Sign in". */
const staffForm = (page: Page) => page.getByRole("form", { name: "Sign in", exact: true }).filter({ visible: true });
export const loginField = (page: Page, label: string) => staffForm(page).getByLabel(label, { exact: true });

export async function enterStaffPassword(page: Page, account: Pick<SeededUser, "email" | "password">) {
  await page.goto("/login");
  // The auth shell's Suspense fallback can briefly coexist with the final form.
  await page.waitForLoadState("networkidle");
  await expect(staffForm(page)).toHaveCount(1);
  await loginField(page, "Email").fill(account.email);
  await loginField(page, "Password").fill(account.password);
  await staffForm(page).getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Filling all six digits mimics one-time-code autofill. Verification must start without a click. */
export async function enterMfaCode(page: Page, code: string) {
  const group = page.getByRole("group", { name: "6-digit code" });
  await group.getByRole("textbox", { name: "Digit 1 of 6" }).fill(code);
}

/** Complete setup on the disposable stack without saving the key or recovery codes. */
export async function finishMfaSetup(page: Page) {
  const qr = page.getByAltText("QR code to add HOPE Club ERP to your authenticator app");
  await qr.waitFor({ state: "visible" });
  await qr.evaluate((image: HTMLImageElement) => image.decode());
  const key = page.getByTestId("mfa-secret");
  await expect(key).toBeHidden();
  await page.getByText("Can't scan it? Enter a setup key instead", { exact: true }).click();
  await expect(key).toBeVisible();
  const secret = (await key.innerText()).replace(/\s+/g, "");
  await enterMfaCode(page, await generate({ secret }));
  await page.getByRole("checkbox", { name: /I have saved these codes/ }).check();
  await page.getByRole("button", { name: "Continue to the portal" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

/** Signs in through the real screens: password, then the authenticator step for admin/finance. */
export async function signIn(page: Page, role: Role): Promise<void> {
  const account = user(role);
  await enterStaffPassword(page, account);
  if (account.totpSecret) {
    await expect(page.getByRole("form", { name: "Two-step verification" })).toBeVisible();
    await enterMfaCode(page, await totp(account.totpSecret));
  }
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome back");
}

/** Wait for hydration and the current grid request before clicking a server-rendered row. */
export async function openUserMenu(page: Page, name: string): Promise<void> {
  const trigger = page.locator('[aria-busy="false"]').getByRole("button", { name: `Actions for ${name}`, exact: true });
  await expect(trigger).toBeEnabled();
  await trigger.click();
  await expect(page.getByRole("menu")).toBeVisible();
}

/** Opens Users → ⋯ → Impersonate for `name` and returns the new tab. */
export async function impersonate(page: Page, name: string): Promise<Page> {
  await page.goto("/admin/users");
  await openUserMenu(page, name);
  const opened = page.waitForEvent("popup");
  await page.getByRole("menuitem", { name: "Impersonate", exact: true }).click();
  const view = await opened;
  await view.waitForLoadState();
  return view;
}

/** WCAG 2.2 A/AA scan. The acceptance bar (build plan M7.4): no serious or critical violations. */
export async function accessibilityProblems(page: Page, label: string): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => {
      // MFA node HTML can contain the setup secret or a QR data URI.
      const details = new URL(page.url()).pathname === "/mfa" ? [] : v.nodes.slice(0, 4).map((node) =>
        [node.html.slice(0, 140), node.failureSummary].filter(Boolean).join(" "),
      );
      return `${label}: ${v.id} — ${v.help} — ${details.join(" | ")}`;
    });
}

export async function expectAccessible(page: Page, label: string): Promise<void> {
  // Scan the settled page: screens re-read their data from the API when they open, and dialogs
  // fade their backdrop in — mid-way, text behind it would be judged against a half-drawn overlay.
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
  expect(await accessibilityProblems(page, label), `accessibility violations on ${label}`).toEqual([]);
}

/**
 * A raw POST through /bff with the signed-in page's cookies, the way the portal's own scripts
 * call the API. Used to prove the server refuses what the screens would never offer.
 */
export async function bffPost(page: Page, path: string, data: unknown, options: { csrf?: boolean; idempotencyKey?: string } = {}) {
  const cookies = await page.context().cookies();
  const csrf = cookies.find((c) => c.name === "__Host-hope_csrf")?.value ?? "";
  return page.request.post(`/bff${path}`, {
    data,
    headers: {
      origin: new URL(page.url()).origin,
      ...(options.csrf === false ? {} : { "x-csrf-token": csrf }),
      ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
    },
  });
}

/** Identity fixtures exist only on the disposable stack. */
export function identityFixtures() {
  return JSON.parse(readFileSync(path.resolve(process.cwd(), "e2e/.auth/users.json"), "utf8")) as {
    donorNewRecord: SeededUser & { phone: string };
    donorNeedsPhone: SeededUser & { phone: string };
    donorLinkTarget: { donorId: string; donorCode: string; phone: string };
    donorSetup: { donorCode: string; setupCode: string };
  };
}

export async function donorSignIn(page: Page, identifier: string, password: string) {
  await page.goto("/login?as=donor");
  const form = page.getByRole("form", { name: "Donor sign in" });
  await form.getByLabel("Email or Donor ID").fill(identifier);
  await form.getByLabel("Password", { exact: true }).fill(password);
  await form.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/my$/);
}

/** Exercise the visible, portalled options. Both Select and Combobox expose the original value. */
export async function chooseOption(trigger: Locator, choice: string | { index: number } | { label: string } | { includes: string }) {
  await trigger.click();
  const page = trigger.page();
  const options = page.getByRole("listbox").getByRole("option");
  const option = typeof choice === "string" ? options.and(page.locator("[data-option=" + JSON.stringify(choice) + "]"))
    : "index" in choice ? options.nth(choice.index)
    : "includes" in choice ? options.filter({ hasText: choice.includes })
    : page.getByRole("option", { name: choice.label, exact: true });
  await option.click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
}

export async function typeDate(input: Locator, iso: string) {
  const [year, month, day] = iso.split("-");
  await input.fill([day, month, year].join("/"));
}
