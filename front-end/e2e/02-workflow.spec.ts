import { vendorImages } from "./vendor-images";
import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./test";
import { PACE, chooseOption, bffPost, expectAccessible, signIn } from "./helpers";

/**
 * The main journey (docs/01-frontend.md §9), each step done by the role that owns it:
 * donor → donation with a part payment → second payment → receipt → project → allocation →
 * dashboard and audit trail → spreadsheet import.
 */
test.describe.configure({ mode: "serial" });

const stamp = Date.now().toString(36);
const donorName = `Bilal Ahmed ${stamp}`;
const vendorName = "Clear Water Services";
let vendorCode = "";
const projectTitle = `Hand pump ${stamp}`;
let finance: Page;
let admin: Page;
let manager: Page;
let pm: Page;
let donationId = "";

test.beforeAll(async ({ browser }) => {
  finance = await (await browser.newContext()).newPage();
  await signIn(finance, "finance");
});

test.afterAll(async () => {
  await finance.context().close();
  await admin?.context().close();
  await manager?.context().close();
  await pm?.context().close();
});

test("finance creates a donor", async () => {
  await finance.goto("/donors");
  // With no donors yet the empty state offers the same action as the page header.
  await finance.getByRole("button", { name: "New donor" }).first().click();
  const sheet = finance.getByRole("dialog");
  await sheet.getByLabel("Full name").fill(donorName);
  await sheet.getByLabel("Email").fill(`bilal.${stamp}@example.org`);
  await sheet.getByLabel("Phone").fill("+92 300 1234567");
  await sheet.getByLabel("City").fill("Lahore");
  await sheet.getByRole("button", { name: "Create donor" }).click();
  await expect(sheet).toBeHidden();
  await expect(finance.getByRole("link", { name: donorName })).toBeVisible();
});

test("a 100,000 donation with a 40,000 payment is Partial; paying 60,000 makes it Paid (M3.5)", async () => {
  const { file } = await vendorImages(finance);
  await finance.goto("/donations?new=true");
  const sheet = finance.getByRole("dialog");
  await sheet.getByRole("combobox").click();
  await finance.getByPlaceholder("Search donors by name, code or full email").fill(donorName);
  await finance.getByRole("option", { name: new RegExp(donorName) }).click();
  await sheet.getByRole("button", { name: "Continue" }).click();

  await sheet.getByLabel("Amount").fill("100000");
  await sheet.getByRole("button", { name: "Continue" }).click();

  // The sheet's Payment Mode: part now, the rest outstanding.
  await sheet.getByRole("radio", { name: /^Installment/ }).check();
  await sheet.getByLabel(/^Amount received now \(PKR\)/).fill("40000");
  await sheet.getByLabel("Transaction ID").fill(`FT-${stamp}`);
  await sheet.locator("input[type=file]").setInputFiles({
    name: "transfer.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF"),
  });
  await expect(sheet.getByText("Uploaded · PDF")).toBeVisible();
  await sheet.getByRole("button", { name: "Continue" }).click();

  await expect(sheet.getByText("PKR 60,000", { exact: false })).toBeVisible(); // outstanding after payment
  await sheet.getByRole("button", { name: "Save donation" }).click();
  await expect(sheet).toBeHidden();

  const row = finance.getByRole("row", { name: new RegExp(donorName) });
  await expect(row.getByText("Partial")).toBeVisible();

  const list = await finance.request.get("/bff/donations?limit=1");
  donationId = ((await list.json()) as { data: { id: string }[] }).data[0]!.id;
  const amount = row.getByRole("button", { name: "View payment proof, PKR 100,000.00" });
  const inline = await finance.evaluate(() => navigator.pdfViewerEnabled !== false);
  const pdf = inline ? finance.waitForResponse(r => r.url().includes("/proofs/") && r.url().endsWith("/file")) : null;
  await amount.press("Enter");
  const viewer = finance.getByRole("dialog", { name: "Payment proof" });
  const link = viewer.getByRole("link", { name: "Open in a new tab" });
  await expect(link).toHaveAttribute("href", new RegExp("^/bff/donations/" + donationId + "/proofs/[^/]+/file$"));
  const path = (await link.getAttribute("href"))!;
  if (pdf) {
    const response = await pdf;
    expect(response.headers()["content-type"]).toContain("application/pdf");
    expect(new URL(response.url()).pathname).toBe(path);
    await expect(viewer.locator("iframe")).toHaveAttribute("src", path);
    const opened = finance.waitForEvent("popup");
    await viewer.getByRole("link", { name: "Open in a new tab" }).click();
    const pdfTab = await opened;
    await expect(pdfTab).toHaveURL(response.url());
    await pdfTab.close();
  } else {
    await expect(viewer.locator("iframe")).toHaveCount(0);
    await expect(viewer.getByText(/This device can't show a PDF/)).toBeVisible();
    const response = await finance.request.get(path);
    expect(response.headers()["content-type"]).toContain("application/pdf");
  }
  await expect(finance).toHaveURL(/\/donations(\?.*)?$/);
  await finance.keyboard.press("Escape");
  await expect(amount).toBeFocused();
  await row.getByText("Partial").click();
  await expect(finance).toHaveURL(new RegExp("/donations/" + donationId));
  await finance.getByRole("button", { name: "Add proof" }).click();
  const upload = finance.getByRole("dialog", { name: "Add proof" });
  await upload.locator("input[type=file]").setInputFiles(file);
  await expect(upload.getByRole("img", { name: "Payment proof preview" })).toBeVisible();
  await upload.getByRole("button", { name: "Save proof" }).click();
  await finance.getByRole("button", { name: /^Image · 2/ }).click();
  await expect(viewer.getByText("2 of 2")).toBeVisible();
  await viewer.getByRole("button", { name: "Enlarge" }).click();
  const image = await viewer.getByRole("img").getAttribute("src");
  expect(image).toMatch(/^\/bff\/donations\/[^/]+\/proofs\/[^/]+\/file$/);
  const popup = finance.waitForEvent("popup");
  await viewer.getByRole("link", { name: "Open in a new tab" }).click();
  const tab = await popup;
  await expect(tab).toHaveURL(new URL(image!, finance.url()).href);
  await tab.close();
  await viewer.getByRole("button", { name: "Previous" }).click();
  await expect(viewer.getByRole("link", { name: "Open in a new tab" })).toHaveAttribute("href", path);
  if (inline) await expect(viewer.locator("iframe")).toHaveAttribute("src", path);
  await finance.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await finance.getByRole("button", { name: "Record payment" }).click();
  const dialog = finance.getByRole("dialog");
  await dialog.getByLabel(/^Amount/).fill("60000");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog).toBeHidden();
  await expect(finance.getByRole("heading", { level: 1 }).getByText("Paid")).toBeVisible();
});

test("an overpayment is refused by the server, not just the form", async () => {
  const res = await bffPost(finance, `/donations/${donationId}/payments`, {
    method: "cash",
    amount: "1",
    paymentDate: new Date().toISOString().slice(0, 10),
  }, { idempotencyKey: randomUUID() });
  expect(res.status()).toBe(422);
  expect(((await res.json()) as { type: string }).type).toContain("payment-exceeds-donation");
});

test("finance issues a receipt and previews it", async () => {
  await finance.goto("/receipts?new=true");
  const dialog = finance.getByRole("dialog");
  await dialog.getByRole("combobox", { name: /^Donor\b/ }).click();
  await finance.getByPlaceholder("Search donors by name, code or full email").fill(donorName);
  await finance.getByRole("option", { name: new RegExp(donorName) }).click();
  await chooseOption(dialog.getByLabel("Donation", { exact: true }), { index: 1 });
  await expect(dialog.getByText("Receipt amount")).toBeVisible();
  await dialog.getByRole("button", { name: "Issue receipt" }).click();
  await expect(dialog).toBeHidden();

  const row = finance.getByRole("row", { name: new RegExp(donorName) });
  await expect(row.getByText(/RCPT-\d{4}-\d{6}/)).toBeVisible();
  await expect(row.getByText("Issued")).toBeVisible(); // the PDF job has finished

  await row.getByRole("button", { name: /^Actions for RCPT-/ }).click();
  await finance.getByRole("menuitem", { name: "Preview" }).click();
  const frame = finance.frameLocator("iframe[title^='Preview of receipt']");
  await expect(frame.getByRole("heading", { name: "Donation Receipt", exact: true })).toBeVisible();
  await expect(frame.getByRole("cell", { name: donorName, exact: true })).toBeVisible();
  const payment = frame.getByRole("row").filter({ hasText: "Donation Amount (PKR):" });
  await expect(payment.getByRole("cell", { name: "100,000", exact: true })).toBeVisible();
  await finance.keyboard.press("Escape");

  // A second active receipt for the same donation is refused.
  const again = await bffPost(finance, "/receipts", { donationId });
  expect(again.status()).toBe(409);
});

test("an administrator adds a project name and a project type in Admin → Lookups", async ({ browser }) => {
  // Reuse this session for audit and import, leaving Manager Operations a sign-in for invitations.
  admin = await (await browser.newContext()).newPage();
  await signIn(admin, "admin");
  await admin.goto("/admin/lookups");
  await expect(admin.getByRole("tab", { name: "Projects" })).toHaveAttribute("aria-selected", "true");
  // The names from the club's tracking sheet are already there.
  await expect(admin.getByRole("region", { name: "Water", exact: true })).toBeVisible();
  // Scanned before anything is added: a success message that is fading out is not a fair reading.
  await expectAccessible(admin, "/admin/lookups");

  await admin.getByRole("button", { name: "Add project" }).click();
  await admin.getByRole("dialog").getByLabel("Name").fill(projectTitle);
  await admin.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  const parent = admin.getByRole("region", { name: projectTitle, exact: true });
  await parent.getByRole("button", { name: /No types/ }).click();
  await parent.getByRole("button", { name: "Add type to " + projectTitle }).click();
  await expect(admin.getByRole("dialog", { name: "Add a type to " + projectTitle })).toBeVisible();
  await admin.getByRole("dialog").getByLabel("Name").fill("Water pump");
  await admin.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await expect(parent.getByText("Water pump", { exact: true })).toBeVisible();

  // Paid Via carries the receiving account's bank details.
  await admin.getByRole("tab", { name: "Paid Via" }).click();
  await expect(admin.getByRole("cell", { name: "HC UBL", exact: true })).toBeVisible();
});

// Reuse the MFA test session so Manager Operations stays within the sign-in budget.
test("an administrator signs in with an authenticator code and reaches the dashboard (M2.4)", async ({ browser }) => {
  manager = await (await browser.newContext()).newPage();
  const page = manager;
  await signIn(page, "admin");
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

// Lose the first response after the API commits. The second POST must replay that one record.
async function retryLostCreate(page: Page, path: string, save: Locator) {
  const url = "**/bff/" + path;
  const lost = page.waitForEvent("requestfailed", r => r.url().endsWith("/bff/" + path) && r.method() === "POST");
  let id = "";
  await page.route(url, async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    id = (await response.json()).id;
    await route.abort();
  }, { times: 1 });
  await save.click();
  const first = await lost;
  const replay = page.waitForResponse(r => r.url().endsWith("/bff/" + path) && r.request().method() === "POST");
  await save.click();
  const response = await replay;
  expect(response.status()).toBe(200);
  expect((await response.json()).id).toBe(id);
  const key = first.headers()["idempotency-key"];
  expect(key).toBeTruthy();
  expect(response.request().headers()["idempotency-key"]).toBe(key);
}

test("Manager Operations adds a vendor with a picture and both CNIC images", async () => {
  const { slots, file } = await vendorImages(manager);
  await manager.goto("/vendors?new=true");
  const sheet = manager.getByRole("dialog", { name: "Add vendor" });
  await sheet.getByRole("textbox", { name: "Name", exact: true }).fill(vendorName);
  await sheet.getByRole("textbox", { name: "Phone", exact: true }).fill("0300 1234567");
  for (const label of ["Vendor picture", "CNIC front", "CNIC back"]) {
    await sheet.getByLabel(label, { exact: true }).setInputFiles(file);
    await expect(sheet.getByAltText(label + " preview")).toBeVisible();
  }
  expect(slots).toHaveLength(0);
  await retryLostCreate(manager, "vendors", sheet.getByRole("button", { name: "Save vendor" }));
  await expect(sheet).toBeHidden();
  expect(slots.sort()).toEqual(["cnic_back", "cnic_front", "photo"]);
  const row = manager.getByRole("row").filter({ hasText: vendorName });
  vendorCode = await row.getByText(/^VN-\d{6}$/).filter({ visible: true }).innerText();
  await expect(row.getByText("Missing bank details").filter({ visible: true })).toBeVisible();
  const opened: string[] = [];
  manager.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (/^\/bff\/vendors\/[a-f0-9-]{36}$/.test(path)) opened.push(path);
  });
  const link = row.getByRole("link", { name: vendorName });
  await link.hover();
  await manager.waitForLoadState("networkidle");
  expect(opened).toHaveLength(0);
  await link.click();
  await expect(manager.getByRole("button", { name: "Enlarge CNIC back" })).toBeVisible();
  expect(opened.length).toBeGreaterThan(0);
  const stored = await manager.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  for (const value of [vendorCode, vendorName, "0300 1234567", "/e2e-storage/"]) {
    expect(stored).not.toContain(value);
    expect(decodeURIComponent(manager.url())).not.toContain(value);
  }
});

test("a project manager creates a project, records a donation, corrects payment details and issues a receipt", async ({ browser }) => {
  test.setTimeout(180_000 * PACE);
  pm = await (await browser.newContext()).newPage();
  await signIn(pm, "project_manager");
  const vendorRequests: string[] = [];
  pm.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/bff/vendors")) vendorRequests.push(request.method() + " " + path);
  });
  await pm.goto("/projects?new=true");
  const sheet = pm.getByRole("dialog");
  // Title and Type are picked from the lists the administrator just added to.
  await chooseOption(sheet.getByLabel("Title"), { label: projectTitle });
  await expect(sheet.getByLabel("Type")).toHaveAttribute("value", "Water pump");
  await sheet.getByLabel("Type").click();
  await expect(pm.getByRole("listbox").getByRole("option")).toHaveText(["Choose a type…", "Water pump"]);
  await pm.keyboard.press("Escape");
  await expect(pm.getByRole("listbox")).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Type")).toBeFocused();
  await sheet.getByRole("combobox", { name: /Vendor/ }).click();
  await pm.getByPlaceholder("Search vendors by name or ID").fill(vendorCode);
  await pm.getByRole("option", { name: new RegExp(vendorName + ".*" + vendorCode) }).click();
  await sheet.getByLabel("Estimated cost").fill("150000");
  await sheet.getByLabel("Latitude").fill("24.7461");
  await sheet.getByLabel("Longitude").fill("69.8");
  await sheet.getByRole("button", { name: "Create project" }).click();
  await expect(sheet).toBeHidden();
  await expect(pm.getByRole("link", { name: projectTitle })).toBeVisible();
  await expect(pm.getByText(/^HP-\d{4}-\d{4}$/).first()).toBeVisible();

  const link = pm.getByRole("link", { name: projectTitle });
  const path = await link.getAttribute("href");
  if (!path) throw new Error("Missing project link");
  await link.click();
  const vendor = pm.locator("dd").filter({ hasText: vendorCode });
  await expect(vendor).toContainText(vendorName);
  await expect(vendor.getByRole("link")).toHaveCount(0);
  expect([...new Set(vendorRequests)]).toEqual(["GET /bff/vendors/options"]);
  await pm.goto("/projects");
  await pm.getByRole("button", { name: "Board", exact: true }).click();
  await expect(pm.getByRole("listitem", { name: /^Planned, \d+ project/ }).getByRole("link", { name: projectTitle })).toBeVisible();

  await pm.getByRole("button", { name: "Map", exact: true }).click();
  await expect(pm.locator(".maplibregl-canvas")).toBeVisible();
  await expect(pm.locator(`.maplibregl-marker[title*="${projectTitle}"]`)).toBeVisible();

  const name = "Sana Ahmed " + stamp;
  await pm.goto("/donors?new=true");
  await sheet.getByLabel("Full name").fill(name);
  await sheet.getByLabel("Email").fill("sana." + stamp + "@example.org");
  await sheet.getByLabel("Phone").fill("+92 300 3287401");
  await sheet.getByRole("button", { name: "Create donor" }).click();
  await expect(sheet).toBeHidden();

  await pm.goto("/donations?new=true");
  await sheet.getByRole("combobox").click();
  await pm.getByPlaceholder("Search donors by name, code or full email").fill(name);
  await pm.getByRole("option", { name: new RegExp(name) }).click();
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.getByLabel("Amount").fill("1000");
  await chooseOption(sheet.getByRole("combobox", { name: /^Project Optional/ }), { label: projectTitle });
  await expect(sheet.getByLabel("Project Type")).toHaveText("Water pump");
  await sheet.getByRole("combobox", { name: /Which project/ }).click();
  await pm.getByRole("option", { name: /^HP-/ }).click();
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.getByRole("radio", { name: /^Installment/ }).check();
  await sheet.getByLabel(/^Amount received now/).fill("500");
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.getByRole("button", { name: "Save donation" }).click();
  await expect(sheet).toBeHidden();

  const row = pm.getByRole("row").filter({ hasText: name });
  await row.locator('a[href^="/donations/"]').first().click();
  await pm.getByRole("button", { name: "Edit", exact: true }).click();
  await sheet.getByLabel("Amount").fill("1500");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(sheet).toBeHidden();
  await expect(pm.getByRole("heading", { level: 1 })).toContainText("1,500.00");
  await pm.getByRole("button", { name: "Record payment" }).click();
  await sheet.getByLabel(/^Amount/).fill("1000");
  await sheet.getByRole("button", { name: "Record payment" }).click();
  await expect(sheet).toBeHidden();
  const correct = pm.getByRole("button", { name: "Correct details" });
  await expect(correct).toHaveCount(2);
  await correct.first().click();
  await sheet.getByLabel("Transaction ID").fill("PM-" + stamp);
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(pm.getByText("PM-" + stamp, { exact: true })).toBeVisible();
  await expect(pm.getByRole("button", { name: /Reverse payment/ })).toHaveCount(0);

  await pm.goto(path);
  await row.getByRole("button", { name: "Change amount" }).click();
  await expect(sheet.getByText("You can add money, but not lower it")).toBeVisible();
  await sheet.getByLabel(/^New total/).fill("1500");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(sheet).toBeHidden();
  await expect(row).toContainText("1,500.00");

  await pm.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Receipts" }).click();
  await pm.getByRole("button", { name: "Issue receipt" }).first().click();
  await sheet.getByRole("combobox", { name: /^Donor\b/ }).click();
  await pm.getByPlaceholder("Search donors by name, code or full email").fill(name);
  await pm.getByRole("option", { name: new RegExp(name) }).click();
  await chooseOption(sheet.getByLabel("Donation", { exact: true }), { index: 1 });
  await sheet.getByRole("button", { name: "Issue receipt" }).click();
  await expect(sheet).toBeHidden();
  await expect(row.getByText("Issued")).toBeVisible();
  await row.getByRole("button", { name: /^Actions for RCPT-/ }).click();
  await expect(pm.getByRole("menuitem", { name: "Preview" })).toBeVisible();
  await expect(pm.getByRole("menuitem", { name: "Void" })).toHaveCount(0);
  await pm.keyboard.press("Escape");
  await row.getByRole("link", { name }).click();
  await expect(correct.first()).toBeDisabled();
  await expect(pm.getByText(/Ask someone who can void receipts/)).toBeVisible();
  await pm.goto(path);
  await pm.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(pm.getByRole("dialog", { name: "Edit project" })).toBeVisible();
});

test("finance allocates the donation to the project", async () => {
  await finance.goto("/allocations");
  const donation = finance.getByRole("listitem").filter({ hasText: donorName });
  await donation.getByRole("button", { name: "Allocate" }).click();
  const dialog = finance.getByRole("dialog");
  const projectSelect = dialog.getByLabel("Project");
  await chooseOption(projectSelect, { includes: projectTitle });
  await dialog.getByLabel("Amount").fill("60000");
  await expect(dialog.getByText("PKR 40,000", { exact: false })).toBeVisible(); // left on the donation
  await dialog.getByRole("button", { name: "Allocate" }).click();
  await expect(dialog).toBeHidden();

  await expect(donation.getByText("PKR 40,000", { exact: false })).toBeVisible();
  const project = finance.getByRole("listitem").filter({ hasText: projectTitle });
  await expect(project.getByText("41%")).toBeVisible(); // 60,000 plus the manager’s 1,500 of 150,000
});

test("two people edit a project, review the conflict and save without losing either edit", async () => {
  // The project manager opened Edit before Finance allocated. That allocation must not conflict.
  const first = pm.getByRole("dialog", { name: "Edit project" });
  await admin.goto(pm.url());
  await admin.getByRole("button", { name: "Edit", exact: true }).click();
  const second = admin.getByRole("dialog", { name: "Edit project" });
  await second.getByLabel("Representative").fill("Second draft");
  await first.getByLabel("Representative").fill("First editor");
  await first.getByLabel("Deployment area").fill("South district");
  await first.getByRole("button", { name: "Save changes" }).click();
  await expect(first).toBeHidden();
  await second.getByRole("button", { name: "Save changes" }).click();
  await expect(second.getByRole("alert")).toContainText("changed after you opened it");
  await expect(second.getByLabel("Representative")).toHaveValue("Second draft");
  await expect(second.getByRole("button", { name: "Load the latest details" })).toBeFocused();
  await admin.keyboard.press("Enter");
  await expect(second.getByLabel("Deployment area")).toHaveValue("South district");
  await expect(second.getByLabel("Representative")).toHaveValue("Second draft");
  await expect(second.getByText("Now: First editor")).toBeVisible();
  await second.getByRole("button", { name: "Save changes" }).click();
  await expect(second).toBeHidden();
  await pm.reload();
  await expect(pm.getByText("Second draft", { exact: true })).toBeVisible();
  await expect(pm.getByText(/South district/).first()).toBeVisible();
});

test("an administrator raises a series, assigns a type and sees the serial change after allocation", async () => {
  await admin.goto("/admin/lookups");
  const serials = admin.getByRole("region", { name: "Project serials" });
  await serials.getByRole("button", { name: "Set number for FH" }).click();
  const dialog = admin.getByRole("dialog");
  await dialog.getByLabel("Last number used").fill("1177");
  await dialog.getByRole("button", { name: "Save" }).click();
  const next = serials.getByText(/^FH001178-\d{3}$/);
  await expect(next).toBeVisible();
  const firstCode = await next.innerText();

  const water = admin.getByRole("region", { name: "Water", exact: true });
  await water.getByRole("button", { name: "Add type to Water" }).click();
  await dialog.getByLabel("Name").fill("H-Full");
  await expect(dialog.getByLabel("Serial")).toHaveAttribute("value", "H");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(water.getByRole("button", { name: "Edit H-Full" })).toBeVisible();

  await admin.goto("/projects?new=true");
  await chooseOption(dialog.getByLabel("Title"), { label: "Water" });
  await chooseOption(dialog.getByLabel("Type", { exact: false }), { label: "H-Full" });
  await dialog.getByLabel("Deployment area").fill("Serial test area");
  await retryLostCreate(admin, "projects", dialog.getByRole("button", { name: "Create project" }));
  await expect(dialog).toBeHidden();
  const row = admin.getByRole("row").filter({ hasText: firstCode });
  const link = row.getByRole("link", { name: "Water", exact: true });
  const path = await link.getAttribute("href");
  if (!path) throw new Error("Missing project link");
  await link.click();
  await expect(admin.getByRole("navigation", { name: "Breadcrumb" })).toContainText(firstCode);
  await admin.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Allocations" }).click();
  await admin.getByRole("listitem").filter({ hasText: donorName }).getByRole("button", { name: "Allocate" }).click();
  await chooseOption(dialog.getByLabel("Project"), path.split("/").at(-1)!);
  await dialog.getByLabel("Amount").fill("100");
  await dialog.getByRole("button", { name: "Allocate" }).click();
  await expect(dialog).toBeHidden();
  await expect(admin.getByRole("listitem").filter({ hasText: "Water" }).getByText(/^FH011178-\d{3}$/)).toBeVisible();
  await admin.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Projects" }).click();
  const current = admin.getByRole("row").filter({ hasText: /FH011178-\d{3}/ });
  await expect(current.getByRole("link", { name: "Water", exact: true })).toHaveAttribute("href", path);
  await current.getByRole("link", { name: "Water", exact: true }).click();
  const breadcrumb = admin.getByRole("navigation", { name: "Breadcrumb" });
  await expect(breadcrumb).toContainText(/FH011178-\d{3}/);
  const size = admin.viewportSize();
  try {
    await admin.setViewportSize({ width: 360, height: 800 });
    await expect(breadcrumb).toBeVisible();
    expect(await breadcrumb.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  } finally {
    if (size) await admin.setViewportSize(size);
  }
});

test("the administrator sees it all on the dashboard and in the audit log, and imports a spreadsheet", async () => {
  await admin.goto("/dashboard");
  await admin.waitForLoadState("networkidle");
  await expect(admin.getByText("Collected this month")).toBeVisible();
  await expect(admin.getByText("Project pipeline")).toBeVisible();

  // ⌘K finds the donor.
  await admin.keyboard.press("Control+k");
  await admin.getByPlaceholder(/Search donors, projects, receipts/).fill(donorName);
  await admin.getByRole("option", { name: new RegExp(donorName) }).first().click();
  await expect(admin).toHaveURL(/\/donors\/[0-9a-f-]{36}/);
  await expect(admin.getByRole("heading", { level: 1, name: donorName })).toBeVisible();
  await expect(admin.getByText(projectTitle)).toBeVisible(); // the allocation is on the timeline

  await admin.goto("/admin/audit?table=donation_allocations");
  await expect(admin.getByRole("row", { name: /E2E finance/ }).first()).toBeVisible();
  await admin.getByRole("row", { name: /E2E finance/ }).getByRole("button", { name: /^Details of Created/ }).first().click();
  await expect(admin.getByRole("dialog").getByText(/^60000(\.00)?$/)).toBeVisible();
  await admin.keyboard.press("Escape");

  await admin.goto("/admin/import");
  const csv = [
    "Donor Name,Email,Date,Amount,Paid,Method",
    `Imported Person ${stamp},imported.${stamp}@example.org,03/08/2026,"25,000","10,000",Cash`,
    `,,03/08/2026,500,,`,
  ].join("\r\n");
  await admin.getByLabel("Choose a CSV file to import").setInputFiles({ name: "tracking.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(admin.getByText("Rows rejected")).toBeVisible();
  await expect(admin.getByRole("cell", { name: "Donor name is missing" })).toBeVisible();
  await admin.getByRole("button", { name: "Import 1 donation" }).click();
  await expect(admin.getByText("Import complete")).toBeVisible();

  await admin.goto(`/donors?q=${encodeURIComponent(`Imported Person ${stamp}`)}`);
  await expect(admin.getByRole("link", { name: `Imported Person ${stamp}` })).toBeVisible();
});

// Keep money entry on the existing finance session so the admin stays within the API request limit.
let secondDonationId = "";
test("record the same donation twice, confirm the duplicate and fund the selected serial", async () => {
  const sheet = finance.getByRole("dialog");
  const name = "Sana Ahmed " + stamp;
  const next = sheet.getByRole("button", { name: "Continue" });
  const picker = sheet.getByRole("combobox", { name: /Which project/ });
  const serial = /^FH011178-\d{3}/;

  async function give(allocate: boolean) {
    await finance.goto("/donations?new=true");
    await sheet.getByRole("combobox").click();
    await finance.getByPlaceholder("Search donors by name, code or full email").fill(name);
    await finance.getByRole("option", { name: new RegExp(name) }).click();
    await next.click();
    await sheet.getByLabel(/^Amount/).fill("325");
    await chooseOption(sheet.getByRole("combobox", { name: /^Project Optional/ }), { label: "Water" });
    await chooseOption(sheet.getByLabel("Project Type"), { label: "H-Full" });
    await expect(picker).toHaveText("Decide later");
    if (allocate) {
      await picker.click();
      await finance.getByPlaceholder("Search by serial").fill("FH011178");
      await finance.getByRole("option", { name: serial }).click();
      await expect(sheet.getByText("The whole donation is allocated to this project.")).toBeVisible();
    }
    await next.click();
    await sheet.getByRole("radio", { name: /^No payment yet/ }).check();
    await next.click();
    await expect(sheet.getByText("H-Full", { exact: true })).toBeVisible();
    await expect(sheet.getByText(allocate ? serial : "Decide later")).toBeVisible();
    const response = finance.waitForResponse(r => r.url().endsWith("/bff/donations") && r.request().method() === "POST" && r.ok());
    await sheet.getByRole("button", { name: "Save donation" }).click();
    if (allocate) {
      const warning = finance.getByRole("alertdialog", { name: "This may already be recorded" });
      await expect(warning).toContainText("Record No");
      await expect(warning.getByRole("button", { name: "Go back" })).toBeFocused();
      await finance.keyboard.press("Tab");
      await expect(warning.getByRole("button", { name: "Save anyway" })).toBeFocused();
      await finance.keyboard.press("Enter");
    }
    await expect(sheet).toBeHidden();
    return (await (await response).json()) as { id: string; amountAllocated: string };
  }

  const later = await give(false);
  expect(later.amountAllocated).toBe("0.00");
  await finance.goto("/donations/" + later.id);
  await expect(finance.getByText("Given for")).toBeVisible();
  await expect(finance.getByText("Water, H-Full")).toBeVisible();
  await expect(finance.getByText("Not allocated yet")).toBeVisible();
  await finance.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(sheet.getByLabel("Project Type")).toHaveText("H-Full");
  await sheet.getByRole("button", { name: "Cancel" }).click();

  await finance.goto("/allocations");
  await finance.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "Allocate" }).click();
  await expect(sheet.getByText(/Given for Water, H-Full/)).toBeVisible();
  await sheet.getByLabel("Project").click();
  const options = finance.getByRole("listbox").getByRole("option");
  await expect(options.nth(1)).toHaveText(serial);
  await expect(options.filter({ hasText: projectTitle })).toHaveCount(1);
  await finance.keyboard.press("Escape");
  await expect(finance.getByRole("listbox")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Cancel" }).click();

  const now = await give(true);
  expect(now.id).not.toBe(later.id);
  secondDonationId = now.id;
  expect(now.amountAllocated).toBe("325.00");
  await finance.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Projects" }).click();
  await expect(finance.getByText(/^FH021178-\d{3}$/)).toBeVisible();
});

test("a repeated payment can be reviewed before saving anyway", async () => {
  await finance.goto("/donations/" + secondDonationId);
  const editor = await finance.context().newPage();
  await editor.goto(finance.url());
  await editor.getByRole("button", { name: "Edit", exact: true }).click();
  await editor.getByLabel("Notes").fill("Entered alongside payments");
  const dialog = finance.getByRole("dialog", { name: "Record payment" });
  for (const repeated of [false, true]) {
    await finance.getByRole("button", { name: "Record payment" }).click();
    await dialog.getByLabel(/^Amount/).fill("35");
    await dialog.getByRole("button", { name: "Record payment" }).click();
    if (repeated) {
      const warning = finance.getByRole("alertdialog", { name: "This may already be recorded" });
      await expect(warning.getByRole("button", { name: "Go back" })).toBeFocused();
      await finance.keyboard.press("Enter");
      await expect(dialog.getByLabel(/^Amount/)).toHaveValue("35");
      await dialog.getByRole("button", { name: "Record payment" }).click();
      await warning.getByRole("button", { name: "Save anyway" }).click();
    }
    await expect(dialog).toBeHidden();
  }
  await expect(finance.getByRole("button", { name: "Correct details" })).toHaveCount(2);
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(editor.getByRole("dialog")).toBeHidden();
  await expect(editor.getByText("Entered alongside payments", { exact: true })).toBeVisible();
  await editor.close();
});

test("the API is the authority: a forged write from the wrong role is refused", async ({ browser }) => {
  const viewer = await (await browser.newContext()).newPage();
  await signIn(viewer, "viewer");
  const res = await bffPost(viewer, "/donors", { fullName: "Should Not Exist" });
  expect(res.status()).toBe(403);
  // And without the CSRF token even a permitted role is refused.
  const noCsrf = await bffPost(finance, "/donors", { fullName: "No Token" }, { csrf: false });
  expect(noCsrf.status()).toBe(403);
  await viewer.context().close();
});
