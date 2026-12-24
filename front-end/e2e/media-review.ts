import { randomUUID } from "node:crypto";
import { expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { PACE, chooseOption, bffPost, donorAccount, donorSignIn, expectAccessible, signIn } from "./helpers";
import { vendorImages } from "./vendor-images";
import { checkProjectManagerScope } from "./project-whatsapp";

// The disposable worker writes a text marker instead of encoded video. Give the storage
// stand-in a short playable clip so both real players have to decode frames, not just open.
async function videoFixture(page: Page) {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext("2d")!;
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" });
    const chunks: Blob[] = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    const stopped = new Promise<void>(resolve => { recorder.onstop = () => resolve(); });
    recorder.start();
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = "teal";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "white";
      ctx.fillRect(i * 20, 30, 20, 20);
      await new Promise(resolve => setTimeout(resolve, 110));
    }
    recorder.stop();
    await stopped;
    stream.getTracks().forEach(track => track.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  return Buffer.from(bytes);
}

async function play(page: Page) {
  const video = page.locator("video");
  await expect(video).toHaveAttribute("poster", /poster\.webp/);
  await video.evaluate(async (element: HTMLVideoElement) => {
    element.muted = true;
    await element.play();
  });
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
}

export async function reviewInBrowser(browser: Browser, manager: Page, vendor: Page, projectId: string, info: TestInfo) {
  const pm = await (await browser.newContext()).newPage();
  const donor = await (await browser.newContext()).newPage();
  manager.setDefaultTimeout(15_000 * PACE);
  pm.setDefaultTimeout(15_000 * PACE);
  donor.setDefaultTimeout(15_000 * PACE);
  const size = manager.viewportSize();
  const project = "/projects/" + projectId;
  const clip = await videoFixture(manager);
  const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
  async function scan(label: string) {
    for (const theme of ["light", "dark"] as const) {
      await manager.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await manager.setViewportSize({ width, height: 800 });
        await expectAccessible(manager, `Review ${label} ${theme} ${width}`);
        expect(await manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (process.env.REVIEW_SCREENSHOTS)
          await manager.screenshot({ path: info.outputPath(`review-${label}-${theme}-${width}.png`), fullPage: true });
      }
    }
  }
  async function notification(label: string) {
    await manager.goto("/dashboard");
    await manager.getByRole("button", { name: /^Notifications/ }).click();
    await manager.getByRole("list", { name: "Notifications" }).getByRole("button", { name: new RegExp(label) }).first().click();
    await expect(manager).toHaveURL(new RegExp("/media-review.*project=" + projectId));
  }
  async function send(page: Page, caption: string) {
    const { file } = await vendorImages(page);
    await button(page, "After").click();
    await page.getByLabel("Choose files", { exact: true }).setInputFiles(file);
    await expect(page.getByRole("img", { name: "Preview of test.png" })).toHaveAttribute("src", /^blob:/);
    await page.getByLabel("Caption").fill(caption);
    await button(page, "Send 1 file").click();
    await expect(page.getByRole("img", { name: "Preview of test.png" })).toHaveCount(0);
  }
  try {
    await button(vendor, "Add family").click();
    await vendor.getByLabel("Head of family").fill("Review Family");
    await button(vendor, "Send family").click();
    await expect(vendor.getByText("Review Family")).toBeVisible();

    await signIn(pm, "project_manager");
    await expect(pm.getByRole("link", { name: "Review", exact: true })).toHaveCount(0);
    await pm.goto("/media-review");
    await expect(pm).toHaveURL(/\/dashboard$/);
    await pm.goto(project);
    await expect(pm.getByText("No approved photos or videos yet")).toBeVisible();
    await send(pm, "Work completed");
    await expect(pm.getByText("Waiting for review", { exact: true })).toBeVisible({ timeout: 30_000 * PACE });
    await expect(pm.getByText(/An After photo is waiting/)).toBeVisible();
    await send(pm, "Blurry photo");
    await expect(pm.getByText("Waiting for review", { exact: true })).toHaveCount(2, { timeout: 30_000 * PACE });
    await expect(button(pm, "View Work completed")).toHaveCount(0);

    await vendorImages(manager);
    await notification("Photos or videos to review");
    await expect(manager.getByRole("checkbox")).toHaveCount(6);
    await manager.getByRole("button", { name: /Open After photo.*Blurry/ }).click();
    await manager.getByRole("dialog").press("r");
    const rejection = manager.getByRole("dialog", { name: /Reject this file/ });
    await rejection.getByLabel("Reason").fill("Please take a clearer photo");
    await rejection.getByRole("button", { name: "Reject" }).click();
    await expect(manager.getByLabel("Caption")).toHaveValue("Work completed");
    await expect(manager.getByRole("dialog").getByRole("button", { name: "Approve" })).toBeEnabled();
    await manager.keyboard.press("Escape");
    const notice = manager.locator("[data-sonner-toast]").filter({ hasText: "Rejected" });
    const dismiss = notice.getByRole("button", { name: "Close toast" });
    await expect(dismiss).toBeVisible();
    expect(await dismiss.evaluate(el => Math.min(el.clientWidth, el.clientHeight))).toBeGreaterThanOrEqual(24);
    await dismiss.click();
    await expect(notice).toHaveCount(0);
    await expect(manager.getByRole("checkbox")).toHaveCount(5);
    await pm.reload();
    await expect(pm.getByText("Please take a clearer photo")).toBeVisible();
    await scan("grid");
    const open = manager.getByRole("button", { name: /Open After photo.*Work completed/ });
    await open.press("Enter");
    await expect(manager.getByRole("dialog")).toBeVisible();
    await scan("viewer");
    await chooseOption(manager.getByLabel("Stage", { exact: true }), "during");
    await manager.getByLabel("Caption").fill("Checked work");
    await manager.getByRole("dialog").press("a");
    // Escape is ignored while the decision is being saved: wait for the next file (any: they were uploaded side by side).
    await expect(manager.getByLabel("Caption")).not.toHaveValue("Checked work");
    await expect(manager.getByRole("dialog").getByRole("button", { name: "Approve" })).toBeEnabled();
    await manager.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
    await manager.getByRole("checkbox", { name: /Site$/ }).check();
    await manager.getByRole("checkbox", { name: /Entrance$/ }).check();
    await button(manager, "Approve 2").click();
    await expect(manager.getByRole("checkbox")).toHaveCount(2);
    await button(manager, "Select whole project").click();
    await button(manager, "Approve 2").click();
    await expect(manager.getByText("No photos or videos match these filters.")).toBeVisible();

    await notification("Families to review");
    await expect(manager.getByRole("tab", { name: "Families" })).toHaveAttribute("aria-selected", "true");
    const row = manager.getByRole("row").filter({ hasText: "Review Family" });
    await expect(row).toBeVisible();
    await scan("families");
    await row.getByRole("button", { name: "Reject…" }).click();
    await scan("reason");
    await button(manager, "Cancel").click();
    await row.getByRole("button", { name: "Approve" }).click();
    await expect(row).toHaveCount(0);

    await pm.reload();
    await expect(pm.getByText("1 family served.")).toBeVisible();
    const before = pm.getByRole("region", { name: "Before photos and videos" }).getByRole("button", { name: /^View / });
    await expect(before.nth(0)).toHaveAccessibleName("View Site");
    await expect(before.nth(1)).toHaveAccessibleName("View Entrance");
    await expect(pm.getByRole("region", { name: "During photos and videos" }).getByRole("button", { name: "View Checked work" })).toBeVisible();
    await expect(pm.getByText("Waiting for review", { exact: true })).toHaveCount(0);
    await expect(pm.getByText("Please take a clearer photo")).toBeVisible();
    await pm.route("**/e2e-storage/**/video.mp4", route => route.fulfill({ body: clip, contentType: "video/webm" }));
    await pm.getByRole("button", { name: /^View During video 1/ }).click();
    await play(pm);

    await manager.goto(project);
    await expect(button(manager, "After")).toBeVisible();
    await send(manager, "Manager photo");
    await expect(button(manager, "View Manager photo")).toBeVisible({ timeout: 30_000 * PACE });

    const account = donorAccount();
    const date = new Date().toISOString().slice(0, 10);
    const created = await bffPost(manager, "/donations", {
      donorId: account.donorId, donationDate: date, amount: "1000.00", purpose: "Project video test",
      payment: { method: "cash", amount: "1000.00", paymentDate: date },
    }, { idempotencyKey: randomUUID() });
    expect(created.status()).toBe(201);
    const donationId: string = (await created.json()).id;
    const allocated = await bffPost(manager, "/allocations", { donationId, projectId, amount: "1000.00" });
    expect(allocated.ok()).toBe(true);
    await donorSignIn(donor, account.email, account.password);
    await vendorImages(donor);
    await donor.route("**/e2e-storage/**/video.mp4", route => route.fulfill({ body: clip, contentType: "video/webm" }));
    await donor.goto("/my/donations/" + donationId);
    const video = donor.getByRole("button", { name: /^Open video/ });
    await expect(video.locator("img")).toHaveAttribute("src", /poster\.webp/);
    await video.click();
    await play(donor);
    await checkProjectManagerScope(pm, projectId, date);
  } finally {
    manager.setDefaultTimeout(0);
    await pm.context().close();
    await donor.context().close();
    if (size) await manager.setViewportSize(size);
    await manager.emulateMedia({ colorScheme: "light" });
  }
}
