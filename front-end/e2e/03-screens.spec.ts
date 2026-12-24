import { COOKIE_VENDOR_ACCESS } from "@hope/shared";
import { reviewInBrowser } from "./media-review";
import { projectWhatsapp } from "./project-whatsapp";
import { vendorImages } from "./vendor-images";
import { randomUUID } from "node:crypto";
import { invitationPath } from "./invitation";
import { expect, type Page } from "@playwright/test";
import { test } from "./test";
import { PACE, chooseOption, typeDate, vendorAccounts, accessibilityProblems, bffPost, donorAccount, donorSignIn, enterStaffPassword, expectAccessible, finishMfaSetup, signIn } from "./helpers";

/**
 * Accessibility sweep (build plan M7.4): every screen is scanned with axe for WCAG 2.2 A/AA,
 * in the light and the dark theme, and must have no serious or critical violation.
 * 02-workflow supplies the records. Other specs may have updated them before this scan.
 */
const SCREENS: { path: string; heading: string | RegExp }[] = [
  { path: "/dashboard", heading: /Welcome back/ },
  { path: "/donors", heading: "Donors" },
  { path: "/donors/link-requests", heading: "Portal requests" },
  { path: "/donations", heading: "Donations" },
  { path: "/payments", heading: "Payments" },
  { path: "/projects", heading: "Projects" },
  { path: "/projects?view=board", heading: "Projects" },
  { path: "/projects?view=map", heading: "Projects" },
  { path: "/allocations", heading: "Allocations" },
  { path: "/receipts", heading: "Receipts" },
  { path: "/reports", heading: "Reports" },
  { path: "/admin/users", heading: "Users" },
  { path: "/admin/audit", heading: "Audit log" },
  { path: "/admin/import", heading: "Import" },
  { path: "/admin/lookups", heading: "Lookups" },
  { path: "/admin/announcements", heading: "Announcements" },
  // The e2e `admin` is the super admin: the only role that has this screen.
  { path: "/admin/anomalies", heading: "Anomalies" },
  // Super admins only, like Anomalies (roles:manage).
  { path: "/admin/roles", heading: "Roles" },
];

// The setup QR and key must never be included in a trace.
test.use({ trace: "off" });
let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  await signIn(page, "admin");
});

test.afterAll(async () => {
  await page.context().close();
});

test("donation form, staff review, acceptance and a returning donor", async ({ browser }, info) => {
  test.setTimeout(240_000 * PACE);
  const pm = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const visitor = await (await browser.newContext({ viewport: { width: 360, height: 800 } })).newPage();
  const donor = "Marwa Qasim";
  const phone = "0316 4196527";
  const reference = "TRX-01501";
  const submit = (label: string) => visitor.getByRole("button", { name: label }).press("Enter");
  async function scan(screen: Page, label: string) {
    for (const theme of ["light", "dark"] as const) {
      await screen.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await screen.setViewportSize({ width, height: 800 });
        await expectAccessible(screen, label + " " + theme + " " + width);
        expect(await screen.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label).toBe(true);
        if (process.env.FORM_SCREENSHOTS) {
          await screen.screenshot({ path: info.outputPath(label + "-" + theme + "-" + width + ".png"), fullPage: true,
            mask: [screen.locator("p").filter({ hasText: /\/give\// })] });
        }
      }
    }
  }
  try {
    await signIn(pm, "project_manager");
    await expect(pm.getByText(/recorded by you or another project manager/)).toBeVisible();
    await pm.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Donor submissions" }).press("Enter");
    await pm.getByRole("button", { name: "Create my link" }).press("Enter");
    const share = pm.getByRole("link", { name: "Share on WhatsApp" });
    await expect(share).toBeVisible();
    const url = new URL((await share.getAttribute("href"))!).searchParams.get("text")!;
    const signedIn = await pm.context().newPage();
    await signedIn.goto(url);
    await expect(signedIn.getByRole("textbox", { name: "Phone number" })).toBeVisible();
    await signedIn.close();
    const { file } = await vendorImages(visitor);
    const leaked: string[] = [];
    visitor.on("request", request => {
      if (request.url().includes("/bff/donation-form/") && (request.headers().referer || request.headers()["x-csrf-token"] || request.url().includes("/give/")))
        leaked.push("public request included a credential");
    });
    const opened = await visitor.goto(url);
    expect(opened?.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(visitor.locator('meta[name=robots]')).toHaveAttribute("content", /noindex/);
    const phoneField = visitor.getByLabel("Phone number");
    await expect(phoneField).toBeVisible();
    await scan(visitor, "phone");
    await phoneField.fill(phone);
    await expect(visitor.getByRole("button", { name: "Continue" })).toBeEnabled();
    await submit("Continue");
    await visitor.getByLabel("Full name").fill(donor);
    await visitor.getByLabel("City").fill("Karachi");
    await scan(visitor, "details");
    await submit("Continue");
    for (const returning of [false, true]) {
      if (returning) {
        await submit("Send another donation");
        await phoneField.fill("+92 316 4196527");
        await expect(visitor.getByText("Welcome back, Marwa Q.")).toBeVisible();
        await submit("Continue");
        await expect(visitor.getByLabel("Full name")).toHaveCount(0);
      }
      await visitor.getByLabel("Amount", { exact: false }).fill(returning ? "751" : "750");
      if (!returning) await scan(visitor, "donation");
      await submit("Continue");
      if (!returning) {
        await submit("Continue");
        await expect(visitor.getByText("Add your payment proof.")).toBeVisible();
        await expect(visitor.getByLabel("Reference No.")).toHaveAttribute("aria-invalid", "true");
      }
      await chooseOption(visitor.getByLabel("Paid via"), { index: 1 });
      await visitor.getByLabel("Reference No.").fill(returning ? "trX 01501" : reference);
      await expect(visitor.getByLabel("Paid via")).not.toHaveAttribute("aria-invalid", "true");
      await expect(visitor.getByLabel("Reference No.")).not.toHaveAttribute("aria-invalid", "true");
      await visitor.locator('input[type=file]').setInputFiles(file);
      await expect(visitor.getByText("Uploaded", { exact: true })).toBeVisible();
      if (!returning) await scan(visitor, "payment");
      await submit("Continue");
      await expect(visitor.getByRole("heading", { name: "Review and send" })).toBeVisible();
      if (!returning) {
        await expect(visitor.getByText(donor)).toBeVisible();
        await scan(visitor, "review");
      }
      const sending = visitor.waitForResponse(r => r.url().endsWith("/donation-form/submissions"));
      await submit("Send donation");
      const response = await sending;
      if (returning) {
        expect(response.status()).toBe(409);
        const ref = visitor.getByLabel("Reference No.");
        await expect(ref).toHaveAttribute("aria-invalid", "true");
        await expect(visitor.getByText(/We already have a donation with this reference number/)).toBeVisible();
        await ref.fill("TRX-01502");
        await submit("Continue");
        await submit("Send donation");
      } else expect(response.status()).toBe(201);
      await expect(visitor.getByText("Thank you. We have received your donation details.")).toBeVisible();
      await expect(visitor.getByRole("link", { name: "hope.brandmatrix.net" })).toHaveAttribute("href", "/login?as=donor");
      expect(visitor.url() === url).toBe(true);
      expect(await visitor.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(/Marwa|4196527|01501|01502/);
      expect(leaked).toEqual([]);
      if (returning) break;
      await scan(visitor, "thanks");
      await pm.reload();
      const row = pm.getByRole("row").filter({ hasText: reference });
      await expect(row).toBeVisible();
      await scan(pm, "submissions");
      const amount = row.getByRole("button", { name: /View payment proof/ });
      await amount.press("Enter");
      await expect(pm.getByRole("button", { name: "Enlarge" })).toBeVisible();
      await scan(pm, "submission-proof");
      await pm.keyboard.press("Escape");
      await expect(amount).toBeFocused();
      await row.getByRole("link", { name: donor }).press("Enter");
      await expect(pm.getByText("New donor", { exact: true })).toBeVisible();
      await expect(pm.getByRole("button", { name: "Enlarge" })).toBeVisible();
      await scan(pm, "submission");
      await pm.getByRole("button", { name: "Reject" }).press("Enter");
      await expect(pm.getByLabel("Note for staff")).toBeVisible();
      await scan(pm, "reject");
      await pm.keyboard.press("Escape");
      await pm.getByRole("button", { name: "Accept", exact: true }).press("Enter");
      await pm.getByRole("link", { name: /Open donation/ }).press("Enter");
      await pm.getByRole("region", { name: "Payment proofs" }).getByRole("button", { name: /Image/ }).press("Enter");
      await expect(pm.getByRole("dialog").getByText(/Sent by the donor/)).toBeVisible();
      await expect(pm.getByRole("button", { name: "Enlarge" })).toBeVisible();
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    const footer = page.locator("aside").getByText(/Donor data is confidential/);
    await expect(footer).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1280, height: 800 });
  } finally {
    await visitor.context().close();
    await pm.context().close();
  }
});

test("donor portal submission, staff decision and refreshed donations", async ({ browser }, info) => {
  test.setTimeout(220_000 * PACE);
  const donor = await (await browser.newContext()).newPage();
  const account = donorAccount();
  const press = (name: string) => donor.getByRole("button", { name, exact: true }).press("Enter");
  const submissions = donor.getByRole("region", { name: "Your submissions" });
  const figures = donor.getByRole("region", { name: "Your giving in figures" });
  async function scan(label: string) {
    for (const theme of ["light", "dark"] as const) {
      await donor.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await donor.setViewportSize({ width, height: 800 });
        await expectAccessible(donor, label + " " + theme + " " + width);
        expect(await donor.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label).toBe(true);
        if (process.env.PORTAL_SCREENSHOTS) {
          await donor.screenshot({ path: info.outputPath("portal-" + label + "-" + theme + "-" + width + ".png"), fullPage: true });
        }
      }
    }
  }
  try {
    await donorSignIn(donor, account.email, account.password);
    const record = donor.getByRole("link", { name: "Record a donation" });
    await expect(record).toBeVisible();
    await expect(submissions).toHaveCount(0);
    const { file } = await vendorImages(donor);
    for (const reject of [false, true]) {
      const totals = await figures.allTextContents();
      const ref = reject ? "PORTAL-01602" : "PORTAL-01601";
      await record.press("Enter");
      await expect(donor).toHaveURL(/\/my\/donations\/new$/);
      await donor.getByLabel("Amount").fill(reject ? "2501" : "2500");
      await donor.getByLabel("Purpose").fill("Water for the school");
      if (!reject) await scan("donation");
      await press("Continue");
      if (!reject) {
        await press("Continue");
        await expect(donor.getByText("Add your payment proof.")).toBeVisible();
        await expect(donor.getByLabel("Reference No.")).toHaveAttribute("aria-invalid", "true");
      }
      await chooseOption(donor.getByLabel("Paid via"), { index: 1 });
      await donor.getByLabel("Reference No.").fill("PORTAL-01601");
      await donor.locator("input[type=file]").setInputFiles(file);
      await expect(donor.getByText("Uploaded", { exact: true })).toBeVisible();
      if (!reject) await scan("payment");
      await press("Continue");
      await expect(donor.getByRole("heading", { name: "Review and send" })).toBeVisible();
      if (!reject) await scan("review");
      await press("Send donation");
      if (reject) {
        await expect(donor.getByText(/We already have a donation with this reference number/)).toBeVisible();
        await expect(donor.getByLabel("Reference No.")).toBeFocused();
        await donor.getByLabel("Reference No.").fill(ref);
        await press("Continue");
        await press("Send donation");
      }
      await expect(donor.getByText("Thank you. We have received your donation details.")).toBeVisible();
      if (!reject) await scan("thanks");
      await donor.getByRole("link", { name: "Back to my donations" }).press("Enter");
      await expect(submissions.getByText(ref)).toBeVisible();
      await expect(submissions.getByText("Waiting for confirmation")).toBeVisible();
      expect(await figures.allTextContents()).toEqual(totals);
      if (!reject) await scan("waiting");
      await page.bringToFront();
      await page.goto("/donations/submissions");
      const row = page.getByRole("row").filter({ hasText: ref });
      await expect(row).toContainText("Donor portal");
      await row.getByRole("link", { name: "E2E Donor" }).press("Enter");
      if (reject) {
        await page.getByRole("button", { name: "Reject", exact: true }).press("Enter");
        await expect(page.getByLabel("Note for staff")).toBeVisible();
        await page.getByLabel("Note for staff").fill("Internal review only");
        await page.getByRole("dialog").getByRole("button", { name: "Reject" }).press("Enter");
        await expect(page.getByText("Rejected", { exact: true })).toBeVisible();
      } else {
        await page.getByRole("button", { name: "Accept", exact: true }).press("Enter");
        await expect(page.getByRole("link", { name: /Open donation/ })).toBeVisible();
      }
      await donor.bringToFront();
      // Headless tabs can both stay focused.
      await donor.evaluate(() => window.dispatchEvent(new Event("focus")));
      if (reject) {
        await expect(submissions.getByText("Not accepted")).toBeVisible();
        await expect(submissions).toContainText("We could not confirm this payment. Please contact our representative.");
        await expect(donor.getByText("Internal review only")).toHaveCount(0);
        expect(await figures.allTextContents()).toEqual(totals);
        await scan("rejected");
      } else {
        await expect(submissions).toHaveCount(0);
        await expect(donor.getByRole("article").filter({ hasText: "Water for the school" }).getByRole("link", { name: /2,500/ })).toBeVisible();
        expect(await figures.allTextContents()).not.toEqual(totals);
      }
    }
  } finally {
    await donor.context().close();
  }
});

test("kit lists and calendars fit both widths and keep the date filters", async ({}, info) => {
  test.setTimeout(180_000 * PACE);
  const size = page.viewportSize();
  page.setDefaultTimeout(15_000 * PACE);
  try {
    await page.goto("/admin/audit?from=2024-02-01&to=2024-02-29");
    const from = page.getByRole("textbox", { name: "From", exact: true });
    await expect(from).toHaveValue("01/02/2024");
    const controls = {
      select: page.getByRole("combobox", { name: "Filter by table" }),
      search: page.getByRole("combobox", { name: "Filter by action" }),
      calendar: page.getByRole("button", { name: "Open calendar" }).first(),
    };
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 800 });
        // Radix closes Select on window resize. Wait until the new viewport has painted.
        await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
        for (const [label, control] of Object.entries(controls)) {
          await control.focus();
          await control.press("Enter");
          const popup = label === "select" ? page.getByRole("listbox") : page.getByRole("dialog");
          await expect(popup).toBeVisible();
          if (label === "calendar") await expect(page.getByRole("grid")).toBeVisible();
          await expectAccessible(page, [label, theme, width].join(" "));
          const box = await popup.boundingBox();
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(width);
          if (process.env.KIT_SCREENSHOTS)
            await page.screenshot({ path: info.outputPath(`kit-${label}-${theme}-${width}.png`) });
          await page.keyboard.press("Escape");
          await expect(popup).toHaveCount(0);
          await expect(control).toBeFocused();
        }
      }
    }
    await from.press("Home");
    await from.press("Shift+ArrowRight");
    await from.press("Shift+ArrowRight");
    await from.press("1");
    await expect(from).toHaveValue("1/02/2024");
    await from.press("5");
    await expect(from).toHaveValue("15/02/2024");
    await expect(page).toHaveURL(/from=2024-02-15/);
    await from.press("Tab");
    await expect(from).toHaveValue("15/02/2024");
    await typeDate(from, "2024-02-09");
    await expect(page).toHaveURL(/from=2024-02-09/);
    await page.getByRole("button", { name: "All dates" }).click();
    await expect(from).toHaveValue("");
    await expect(page).toHaveURL(/from=any/);
    await expect(page).toHaveURL(/to=any/);
    await page.goto("/dashboard");
    await page.goBack();
    await expect(from).toHaveValue("");
  } finally {
    page.setDefaultTimeout(0);
    if (size) await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: "light" });
  }
});

test("the login screen is accessible", async ({ browser }) => {
  const anonymous = await (await browser.newContext()).newPage();
  await anonymous.goto("/login");
  await expect(anonymous.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expectAccessible(anonymous, "/login");
  await anonymous.context().close();
});

for (const theme of ["light", "dark"] as const) {
  test(`every signed-in screen passes axe in the ${theme} theme`, async () => {
    test.setTimeout(300_000 * PACE);
    await page.emulateMedia({ colorScheme: theme });
    // Scan every screen before failing, so one run lists everything there is to fix.
    const problems: string[] = [];
    for (const screen of SCREENS) {
      await page.goto(screen.path);
      await expect(page.getByRole("heading", { level: 1, name: screen.heading }), screen.path).toBeVisible();
      // Let streamed widgets, lazy charts and the map settle before scanning.
      await page.waitForLoadState("networkidle", { timeout: 10_000 * PACE }).catch(() => undefined);
      await expect(page.locator("[aria-busy='true']")).toHaveCount(0);
      problems.push(...(await accessibilityProblems(page, `${screen.path} (${theme})`)));
    }
    // Shell problems repeat on every screen: report each distinct one once, with where it was seen.
    const distinct = new Map<string, string[]>();
    for (const problem of problems) {
      const [where = "", ...rest] = problem.split(": ");
      const what = rest.join(": ").slice(0, 320);
      distinct.set(what, [...(distinct.get(what) ?? []), where]);
    }
    expect([...distinct].map(([what, where]) => `${what}  [${where.length} screen(s), first: ${where[0]}]`)).toEqual([]);
  });
}

test("the WhatsApp receipt window passes axe on desktop and phone", async ({}, info) => {
  // The newest receipt may already have been sent by receipt-whatsapp. This scan only opens it.
  const size = page.viewportSize();
  try {
    await page.goto("/receipts");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: /^Actions for RCPT-/ }).first().click();
    await page.getByRole("menuitem", { name: /^Send on WhatsApp( again)?$/ }).click();
    const dialog = page.getByRole("dialog", { name: "Send receipt on WhatsApp" });
    await expect(dialog.getByRole("textbox", { name: "Message" })).toBeVisible();
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 800 });
        await expectAccessible(page, `Send receipt on WhatsApp ${theme} ${width}`);
        if (process.env.ACCESS_SCREENSHOTS) await page.screenshot({ path: info.outputPath(`sender-${theme}-${width}.png`) });
      }
    }
    await dialog.getByRole("button", { name: "Cancel" }).click();
  } finally {
    if (size) await page.setViewportSize(size);
  }
});

test("vendor portal on a phone, setup, access, uploads and families, staff review and project videos", async ({ browser }, info) => {
  test.setTimeout(240_000 * PACE);
  const { vendor, vendorSetup } = vendorAccounts();
  // Keep the signed-in staff page open in the same browser for access management.
  const phone = await page.context().newPage();
  phone.setDefaultTimeout(15_000 * PACE);
  const button = (name: string) => phone.getByRole("button", { name, exact: true });
  const signInVendor = async (code: string, password: string) => {
    await phone.getByLabel("Vendor ID").fill("vn " + Number(code.slice(3)));
    await phone.getByLabel(/^Password/).fill(password);
    await button("Sign in").click();
    await expect(phone.getByRole("heading", { name: "My projects" })).toBeVisible();
  };
  async function scan(label: string) {
    for (const theme of ["light", "dark"] as const) {
      await phone.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await phone.setViewportSize({ width, height: 800 });
        await expectAccessible(phone, `vendor ${label} ${theme} ${width}`);
        expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (process.env.ACCESS_SCREENSHOTS)
          await phone.screenshot({ path: info.outputPath(`vendor-${label}-${theme}-${width}.png`), fullPage: true });
      }
    }
  }
  try {
    await phone.setViewportSize({ width: 360, height: 800 });
    await phone.goto("/vendor");
    await expect(phone).toHaveURL(/\/vendor\/login$/);
    await scan("login");
    await phone.getByRole("link", { name: /Use the code/ }).click();
    await expect(phone.getByLabel("Setup code")).toBeVisible();
    await scan("setup");
    const password = randomUUID();
    let checks = 0;
    phone.on("request", req => { if (req.url().endsWith("/auth/setup/check")) checks++; });
    await phone.getByLabel("Vendor ID").fill(vendorSetup.vendorCode);
    await phone.getByLabel("Setup code").fill(vendorSetup.setupCode);
    await phone.getByLabel("Setup code").blur();
    expect(checks).toBe(0);
    await button("Continue").click();
    await expect(phone.getByRole("heading", { name: /Welcome, E2E Code Vendor/ })).toBeVisible();
    expect(checks).toBe(1);
    await scan("password");
    await phone.getByLabel(/^New password/).fill(password);
    await phone.getByLabel(/^Confirm password/).fill(password);
    await button("Set password and sign in").click();
    await expect(phone.getByText("No projects have been given to you yet.")).toBeVisible();
    await button("Sign out").click();
    await signInVendor(vendorSetup.vendorCode, password);
    await phone.goto("/vendor/login");
    await expect(phone.getByText("No projects have been given to you yet.")).toBeVisible();

    await page.goto("/vendors/" + vendorSetup.vendorId);
    await page.getByRole("button", { name: "Give a new code" }).click();
    const dialog = page.getByRole("dialog", { name: /Sign-in code for/ });
    await expect(dialog.getByRole("button", { name: "Copy message" })).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText(/5 tries left/)).toBeVisible();
    await page.getByRole("button", { name: "Remove access" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove access" }).click();
    await expect(page.getByRole("button", { name: "Remove access" })).toHaveCount(0);
    await phone.reload();
    await expect(phone).toHaveURL(/\/vendor\/login$/);

    await signInVendor(vendor.vendorCode, vendor.password);
    const link = phone.getByRole("link", { name: /Water pump/ });
    await expect(link).toBeVisible();
    await scan("list");
    await phone.context().clearCookies({ name: COOKIE_VENDOR_ACCESS });
    await link.click();
    await expect(phone).toHaveURL("/vendor/projects/" + vendor.projectId);
    await expect(button("Before")).toBeVisible();
    await expect(button("Take photo")).toHaveCount(0);
    await button("Before").click();
    const { file } = await vendorImages(phone);
    const picker = phone.locator("input[type=file][multiple]");
    await picker.setInputFiles([file, ...["second.png", "entrance.png", "site.png"].map(name => ({ ...file, name }))]);
    await expect(phone.getByRole("img", { name: /^Preview of/ })).toHaveCount(4);
    await phone.getByLabel("Caption").nth(2).fill("Entrance");
    await phone.getByLabel("Caption").nth(3).fill("Site");
    await phone.getByLabel("Caption").first().fill("Before the work");
    await button("During").click();
    await picker.setInputFiles({ name: "field.mp4", mimeType: "video/mp4", buffer: Buffer.from("e2e video") });
    await scan("files");
    await button("Send 5 files").click();
    await expect(phone.getByText("Before the work")).toBeVisible();
    await expect(phone.getByText("Waiting for approval")).toHaveCount(5, { timeout: 60_000 * PACE });
    await phone.getByRole("button", { name: /Open video/ }).click();
    await expect(phone.locator("video")).toBeVisible();
    await phone.keyboard.press("Escape");
    await button("Add family").click();
    await scan("form");
    await phone.getByLabel("Head of family").fill("Test Family");
    await phone.getByLabel("Number of people").fill("4");
    // An access cookie can lapse while filling out a form. Retry the same write with fresh CSRF.
    await phone.context().clearCookies({ name: COOKIE_VENDOR_ACCESS });
    await button("Send family").click();
    await expect(phone.getByText("Test Family")).toBeVisible();
    await scan("project");
    for (const text of ["Test Family", "Before the work"]) {
      await phone.getByRole("article").filter({ hasText: text }).getByRole("button", { name: "Remove" }).click();
      await phone.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
      await expect(phone.getByText(text)).toHaveCount(0);
    }
    await reviewInBrowser(browser, page, phone, vendor.projectId, info);
    await button("Sign out").click();
    await expect(phone).toHaveURL(/\/vendor\/login$/);
    await page.goto("/vendors/" + vendorSetup.vendorId);
    await expect(page.getByRole("heading", { name: "Portal access" })).toBeVisible();
  } finally {
    await phone.close();
  }
});

test("project WhatsApp sends selected files and a report and stops waiting messages", async ({}, info) => {
  test.setTimeout(240_000 * PACE);
  // The preceding review flow approved these files and allocated the seeded donor's gift.
  await projectWhatsapp(page, vendorAccounts().vendor.projectId, info);
});

test("vendor list, record and dialogs work at both widths in both themes", async () => {
  test.setTimeout(180_000 * PACE);
  const size = page.viewportSize();
  await vendorImages(page);
  try {
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 720 });
        const check = async (screen: string) => {
          await expectAccessible(page, screen + " " + theme + " " + width);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        };
        await page.goto("/vendors");
        const link = page.getByRole("link", { name: "Clear Water Services" });
        await expect(link).toBeVisible();
        await expect(page.locator("[aria-busy='true']")).toHaveCount(0);
        if (width === 1280) {
          const footer = page.locator("aside").getByText(/Donor data is confidential/);
          await expect(footer).toBeInViewport({ ratio: 1 });
        }
        await check("list");
        await page.getByRole("button", { name: "Add vendor" }).click();
        await expect(page.getByRole("dialog", { name: "Add vendor" })).toBeVisible();
        await check("add");
        await page.getByRole("button", { name: "Cancel" }).click();
        await link.click();
        await expect(page.getByRole("button", { name: "Enlarge CNIC front" })).toBeVisible();
        await check("record");
        await page.getByRole("button", { name: "Edit", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "Edit vendor" })).toBeVisible();
        await check("edit");
        await page.getByRole("button", { name: "Cancel" }).click();
        await page.getByRole("button", { name: "Enlarge CNIC front" }).click();
        await expect(page.getByRole("dialog", { name: "CNIC front" })).toBeVisible();
        await check("cnic");
        await page.getByRole("button", { name: "Close", exact: true }).click();
        await page.getByRole("button", { name: "Switch off" }).click();
        await expect(page.getByRole("alertdialog")).toBeVisible();
        await check("confirm");
        await page.getByRole("button", { name: "Cancel" }).click();
      }
    }
  } finally {
    if (size) await page.setViewportSize(size);
  }
});

test("project groups and Edit type are accessible on desktop and phone", async () => {
  test.setTimeout(120_000 * PACE);
  const size = page.viewportSize();
  try {
    await page.goto("/admin/lookups?tab=project_types");
    const water = page.getByRole("region", { name: "Water", exact: true });
    await expect(water.getByText("Water Bottles", { exact: true })).toBeVisible();
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 800 });
        const label = theme + " " + width;
        await expectAccessible(page, "Project groups " + label);
        const serials = page.getByRole("region", { name: "Project serials" });
        await expect(serials.getByText("FH", { exact: true })).toBeVisible();
        expect(await serials.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await serials.getByRole("button", { name: "Set number for FH" }).click();
        const number = page.getByRole("dialog", { name: "Set number for FH" });
        await expect(number.getByLabel("Last number used")).toBeVisible();
        await expectAccessible(page, "Set number " + label);
        await number.getByRole("button", { name: "Cancel" }).click();
        expect(await water.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        if (width === 360) {
          await water.getByRole("button", { name: "Actions for Water Bottles" }).click();
          await page.getByRole("menuitem", { name: "Edit" }).click();
        } else {
          await water.getByRole("button", { name: "Edit Water Bottles" }).click();
        }
        const dialog = page.getByRole("dialog", { name: "Edit type" });
        await expect(dialog.getByLabel("Project")).toHaveAttribute("value", "water");
        await expectAccessible(page, "Edit type " + label);
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await expect(dialog).toBeHidden();
      }
    }
  } finally {
    if (size) await page.setViewportSize(size);
  }
});

test("the edit conflict and reloaded fields are accessible in both themes and widths", async () => {
  const size = page.viewportSize();
  const colleague = await page.context().newPage();
  try {
    await page.goto("/projects");
    await page.getByRole("link", { name: /^Hand pump / }).first().click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Edit project" });
    await sheet.getByLabel("Representative").fill("Review draft");
    await colleague.goto(page.url());
    await colleague.getByRole("button", { name: "Edit", exact: true }).click();
    await colleague.getByLabel("Representative").fill("Updated representative");
    await colleague.getByRole("button", { name: "Save changes" }).click();
    await expect(colleague.getByRole("dialog")).toBeHidden();
    await sheet.getByRole("button", { name: "Save changes" }).click();
    const load = sheet.getByRole("button", { name: "Load the latest details" });
    await expect(load).toBeFocused();
    for (const state of ["warning", "review"]) {
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        for (const width of [1280, 360]) {
          await page.setViewportSize({ width, height: 800 });
          await expectAccessible(page, "Conflict " + state + " " + theme + " " + width);
        }
      }
      if (state === "warning") {
        await load.click();
        await expect(sheet.getByText("Now: Updated representative")).toBeVisible();
      }
    }
    await sheet.getByRole("button", { name: "Cancel" }).click();
  } finally {
    await colleague.close();
    if (size) await page.setViewportSize(size);
  }
});

test("payment proof upload, viewer, card and removal at both widths in both themes", async ({}, info) => {
  test.setTimeout(150_000 * PACE);
  const size = page.viewportSize();
  async function scan(label: string) {
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 800 });
        await expectAccessible(page, label + " " + theme + " " + width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (process.env.PROOF_SCREENSHOTS) {
          await page.screenshot({ path: info.outputPath(label + "-" + theme + "-" + width + ".png") });
        }
      }
    }
  }
  try {
    await page.goto("/donations");
    const amount = page.getByRole("button", { name: "View payment proof, PKR 100,000.00" });
    await amount.click();
    const viewer = page.getByRole("dialog", { name: "Payment proof" });
    if (await page.evaluate(() => navigator.pdfViewerEnabled === false))
      await expect(viewer.getByText(/This device can't show a PDF/)).toBeVisible();
    else await expect(viewer.locator("iframe")).toBeVisible();
    await scan("PDF");
    await viewer.getByRole("button", { name: "Next" }).click();
    await expect(viewer.getByRole("button", { name: "Enlarge" })).toBeVisible();
    await scan("Image");
    await page.keyboard.press("Escape");
    await expect(amount).toBeFocused();
    await page.getByRole("row").filter({ has: amount }).locator('a[href^="/donations/"]').first().click();
    const card = page.getByRole("region", { name: "Payment proofs" });
    await expect(card.getByRole("button", { name: /^Image · 2/ })).toBeVisible();
    await card.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await scan("Card");
    await card.getByRole("button", { name: "Add proof" }).click();
    const { file } = await vendorImages(page);
    await page.getByRole("dialog").locator("input[type=file]").setInputFiles(file);
    await expect(page.getByRole("button", { name: "Save proof" })).toBeEnabled();
    await scan("Upload");
    await page.keyboard.press("Escape");
    await card.getByRole("button", { name: /^Remove PDF/ }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await scan("Remove");
    await page.keyboard.press("Escape");
    await page.goto("/donations?new=true");
    const sheet = page.getByRole("dialog", { name: "New donation" });
    await sheet.getByRole("combobox").click();
    await page.getByPlaceholder("Search donors by name, code or full email").fill("Bilal Ahmed");
    await page.getByRole("option", { name: /Bilal Ahmed/ }).first().click();
    await sheet.getByRole("button", { name: "Continue" }).click();
    await sheet.getByLabel(/^Amount/).fill("5000");
    await sheet.getByRole("button", { name: "Continue" }).click();
    await sheet.locator("input[type=file]").setInputFiles(file);
    await expect(sheet.getByText("Uploaded", { exact: true })).toBeVisible();
    await sheet.getByRole("button", { name: "Replace" }).scrollIntoViewIfNeeded();
    await scan("Payment");
  } finally {
    if (size) await page.setViewportSize(size);
  }
});

test("the duplicate warning is keyboard accessible in both themes and widths", async () => {
  const size = page.viewportSize();
  try {
    await page.goto("/donations?new=true");
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("combobox").click();
    await page.getByPlaceholder("Search donors by name, code or full email").fill("Sana Ahmed");
    await page.getByRole("option", { name: /Sana Ahmed/ }).first().click();
    await sheet.getByRole("button", { name: "Continue" }).click();
    await sheet.getByLabel(/^Amount/).fill("325");
    await sheet.getByRole("button", { name: "Continue" }).click();
    await sheet.getByRole("radio", { name: /^No payment yet/ }).check();
    await sheet.getByRole("button", { name: "Continue" }).click();
    await sheet.getByRole("button", { name: "Save donation" }).click();
    const warning = page.getByRole("alertdialog", { name: "This may already be recorded" });
    await expect(warning.getByRole("button", { name: "Go back" })).toBeFocused();
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 800 });
        await expectAccessible(page, "Duplicate warning " + theme + " " + width);
      }
    }
    await page.keyboard.press("Escape");
    await expect(sheet.getByRole("button", { name: "Save donation" })).toBeVisible();
  } finally {
    if (size) await page.setViewportSize(size);
  }
});

test("donation project choices and the serial picker are accessible", async () => {
  test.setTimeout(120_000 * PACE);
  const size = page.viewportSize();
  try {
    await page.goto("/donations?new=true");
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("combobox").click();
    await page.getByPlaceholder("Search donors by name, code or full email").fill("Bilal Ahmed");
    await page.getByRole("option", { name: /Bilal Ahmed/ }).first().click();
    await sheet.getByRole("button", { name: "Continue" }).click();
    await sheet.getByRole("button", { name: "Open calendar" }).click();
    await expect(page.getByRole("grid")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Calendar" })).toHaveCount(0);
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Open calendar" })).toBeFocused();
    await chooseOption(sheet.getByRole("combobox", { name: /^Project Optional/ }), { label: "Water" });
    await chooseOption(sheet.getByLabel("Project Type"), { label: "H-Full" });
    const picker = sheet.getByRole("combobox", { name: /Which project/ });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 800 });
        const label = theme + " " + width;
        await picker.scrollIntoViewIfNeeded();
        await expectAccessible(page, "Donation project fields " + label);
        await picker.click();
        await expect(page.getByRole("option", { name: /Serial test area/ })).toBeVisible();
        await expectAccessible(page, "Donation serial picker " + label);
        await page.keyboard.press("Escape");
        await expect(picker).toBeVisible();
      }
    }
  } finally {
    if (size) await page.setViewportSize(size);
  }
});

test("donation, payment and allocation edits are accessible", async () => {
  test.setTimeout(180_000 * PACE);
  const size = page.viewportSize();
  async function scan(title: string) {
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 800 });
        await expectAccessible(page, title + " " + theme + " " + width);
      }
    }
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    if (size) await page.setViewportSize(size);
  }
  try {
    await page.goto("/donations");
    await page.getByRole("button", { name: /^Actions for donation/ }).first().click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await scan("Edit donation");
    await page.goto("/allocations");
    const pending = page.getByRole("listitem").filter({ hasText: "Sana Ahmed" });
    await pending.getByRole("button", { name: "Allocate" }).click();
    await expect(page.getByRole("dialog").getByText(/Given for Water, H-Full/)).toBeVisible();
    await scan("Allocate donation");
    await page.goto("/payments");
    await page.getByRole("button", { name: /^Actions for payment/ }).first().click();
    await page.getByRole("menuitem", { name: "Correct details" }).click();
    await scan("Correct payment details");
    await page.goto("/projects");
    await page.getByRole("link", { name: /^Hand pump / }).first().click();
    await page.getByRole("button", { name: "Change amount" }).first().click();
    await scan("Change amount");
  } finally {
    if (size) await page.setViewportSize(size);
  }
});

async function openDashboardForShortcuts() {
  await page.goto("/dashboard");
  // Wait for the dashboard and its keyboard listeners to replace the loading skeleton.
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome back");
  await page.waitForLoadState("networkidle");
}

test("record pages and dialogs are accessible too", async () => {
  test.setTimeout(180_000 * PACE);
  await page.emulateMedia({ colorScheme: "light" });

  await page.goto("/donors");
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page).toHaveURL(/\/donors\/[0-9a-f-]{36}/);
  await expect(page.getByText("Timeline")).toBeVisible();
  await expectAccessible(page, "donor detail");

  await page.goto("/projects");
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page.getByText("Funding and progress")).toBeVisible();
  await expectAccessible(page, "project detail");

  await page.goto("/donations?new=true");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectAccessible(page, "new donation sheet");

  await page.goto("/projects?new=true");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectAccessible(page, "new project sheet");

  await openDashboardForShortcuts();
  await page.keyboard.press("Control+k");
  await expect(page.getByPlaceholder(/Search donors, projects, receipts/)).toBeVisible();
  await expectAccessible(page, "command palette");
});

test("the main screens work from the keyboard alone", async () => {
  await openDashboardForShortcuts();
  // "g d" goes to donors, "?" opens the shortcut help, Escape closes it.
  await page.keyboard.press("g");
  await page.keyboard.press("d");
  await expect(page).toHaveURL(/\/donors/);
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog").getByText("Keyboard shortcuts")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Every interactive element shows a visible focus ring when reached with Tab.
  await page.keyboard.press("Tab");
  const outlined = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return false;
    const style = getComputedStyle(el);
    return style.outlineStyle !== "none" || style.boxShadow !== "none";
  });
  expect(outlined, "focused element has a visible focus indicator").toBe(true);
});

test("the invite sheet, invitation states and both MFA screens pass axe in both themes", async ({ browser }) => {
  test.setTimeout(150_000 * PACE);
  const email = `scan-${randomUUID()}@hopeclub.test`;
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const visitor = await context.newPage();
  const originalSize = page.viewportSize();
  async function scan(target: Page, label: string) {
    for (const theme of ["light", "dark"] as const) {
      await target.emulateMedia({ colorScheme: theme });
      await target.setViewportSize({ width: theme === "light" ? 1280 : 360, height: 800 });
      if (label === "/mfa setup" || label === "/mfa sign-in") {
        const boxes = target.getByRole("group", { name: "6-digit code" }).getByRole("textbox");
        await expect(boxes).toHaveCount(6);
        const fits = await boxes.evaluateAll((inputs) => {
          const bounds = inputs.map((input) => input.getBoundingClientRect());
          return bounds.every((box) => box.width >= 44 && box.height >= 52 && box.top === bounds[0]?.top &&
            box.left >= 0 && box.right <= window.innerWidth);
        });
        expect(fits, "All six digits fit in one row with full touch targets").toBe(true);
      }
      await expectAccessible(target, label + " " + theme);
    }
  }
  try {
    await page.goto("/admin/users");
    await page.getByRole("button", { name: "Invite user" }).click();
    await expect(page.getByRole("button", { name: "Send invitation" })).toBeVisible();
    await scan(page, "Invite user");
    await page.keyboard.press("Escape");

    const response = await bffPost(page, "/admin/users", { email, fullName: "Invitation Scan", role: "finance" });
    expect(response.status()).toBe(201);
    await visitor.goto(await invitationPath(email));
    await expect(visitor.getByRole("heading", { name: "Welcome, Invitation Scan" })).toBeVisible();
    await scan(visitor, "/accept-invite");
    const password = randomUUID() + "Aa!";
    await visitor.getByLabel("Password", { exact: true }).fill(password);
    await visitor.getByLabel("Repeat password", { exact: true }).fill(password);
    await visitor.getByRole("button", { name: "Set password and continue" }).click();
    await visitor.getByAltText("QR code to add HOPE Club ERP to your authenticator app").waitFor();
    await scan(visitor, "/mfa setup");
    await finishMfaSetup(visitor);

    // A fresh browser signs in with the just-enrolled account, leaving seed budgets unchanged.
    const fresh = await browser.newContext({ reducedMotion: "reduce" });
    try {
      const returning = await fresh.newPage();
      await enterStaffPassword(returning, { email, password });
      await expect(returning.getByRole("button", { name: "Use a recovery code instead" })).toBeVisible();
      await scan(returning, "/mfa sign-in");
      await returning.getByRole("button", { name: "Use a recovery code instead" }).click();
      await expect(returning.getByLabel("Recovery code")).toBeVisible();
      await scan(returning, "/mfa recovery");
    } finally {
      await fresh.close();
    }
    await visitor.goto("/accept-invite?token=" + randomUUID());
    await expect(visitor.getByRole("heading", { name: "This invitation link has expired" })).toBeVisible();
    await scan(visitor, "/accept-invite expired");
  } finally {
    if (originalSize) await page.setViewportSize(originalSize);
    await context.close();
  }
});
