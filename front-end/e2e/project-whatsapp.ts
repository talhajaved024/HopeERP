import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, type Page, type TestInfo, type Locator } from "@playwright/test";
import { PACE, bffPost, chooseOption, expectAccessible } from "./helpers";

// Reuse the project manager's session from the approval flow.
export async function checkProjectManagerScope(pm: Page, projectId: string, donationDate: string) {
  const donor = await bffPost(pm, "/donors", { fullName: "Field supporter", phone: "0300 1110395" });
  expect(donor.status()).toBe(201);
  const gift = await bffPost(
    pm,
    "/donations",
    { donorId: (await donor.json()).id, donationDate, amount: "1000" },
    { idempotencyKey: randomUUID() },
  );
  expect(gift.status()).toBe(201);
  const allocation = await bffPost(pm, "/allocations", {
    projectId,
    donationId: (await gift.json()).id,
    amount: "1000",
  });
  expect(allocation.status()).toBe(201);
  await pm.reload();
  const card = pm.getByRole("region", { name: "WhatsApp to donors" });
  await expect(
    card.getByText("1 more donor was added by other staff. A manager can message them."),
  ).toBeVisible();
  await card.getByRole("button", { name: "Send photos and videos" }).click();
  const sheet = pm.getByRole("dialog", { name: "Send photos and videos" });
  await expect(sheet.getByRole("checkbox", { name: /Field supporter/ })).toBeVisible();
  await expect(sheet.getByText("E2E Donor")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Cancel" }).click();
}

function outbox() {
  return readFileSync("e2e/.auth/whatsapp-outbox.jsonl", "utf8")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((m) => m.idempotencyKey.startsWith("hope-project-"));
}

export async function projectWhatsapp(page: Page, id: string, info: TestInfo) {
  const size = page.viewportSize();
  page.setDefaultTimeout(15_000 * PACE);
  const card = page.getByRole("region", { name: "WhatsApp to donors" });
  const sheet = page.getByRole("dialog", { name: "Send photos and videos" });
  async function scan(label: string, target: Locator) {
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1280, 360]) {
        await page.setViewportSize({ width, height: 800 });
        await target.scrollIntoViewIfNeeded();
        await expectAccessible(page, "Project WhatsApp " + [label, theme, width].join(" "));
        expect(
          await target.evaluate(
            (node) =>
              node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth,
          ),
        ).toBe(true);
        if (process.env.WHATSAPP_SCREENSHOTS) {
          await target.screenshot({ path: info.outputPath([label, theme, width].join("-") + ".png") });
          if (label === "compose") {
            await sheet.getByRole("checkbox", { name: /Before photo.*Entrance/ }).scrollIntoViewIfNeeded();
            await target.screenshot({ path: info.outputPath(["files", theme, width].join("-") + ".png") });
            await sheet.getByRole("region", { name: "Message preview" }).scrollIntoViewIfNeeded();
          }
        }
      }
    }
  }
  try {
    await page.goto("/projects/" + id);
    await card.getByRole("button", { name: "Send photos and videos" }).click();
    for (const name of [/Before photo.*Entrance/, /During video/, /Before photo.*Site/]) {
      await sheet.getByRole("checkbox", { name }).check();
    }
    await expect(sheet.getByRole("checkbox", { name: /E2E Donor/ })).toBeChecked();
    await sheet.getByRole("checkbox", { name: /Field supporter/ }).uncheck();
    await chooseOption(sheet.getByRole("combobox", { name: "Send from" }), "HOPE_OPERATIONS");
    await sheet.getByLabel("Message", { exact: true }).fill("Thank you, {name}.");
    await expect(sheet.getByRole("region", { name: "Message preview" })).toContainText(
      "Thank you, E2E Donor. Before: Entrance",
    );
    await scan("compose", sheet);
    await sheet.getByRole("button", { name: "Review send" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toHaveAccessibleName("Send 3 photos and videos to 1 donor from HOPE OPERATIONS?");
    await confirm.getByRole("button", { name: "Send", exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(card.getByText("Sent", { exact: true })).toBeVisible({ timeout: 45_000 * PACE });
    await expect(card.getByText("1 sent", { exact: true })).toBeVisible({ timeout: 20_000 * PACE });
    expect(outbox()).toEqual([
      expect.objectContaining({
        from: "HOPE_OPERATIONS",
        to: "923001110001",
        caption: "Thank you, E2E Donor.\n\nBefore: Entrance",
        files: [
          { type: "image", caption: null },
          { type: "video", caption: "During" },
          { type: "image", caption: "Before: Site" },
        ],
      }),
    ]);
    await scan("history", card);
    await card.getByRole("button", { name: "Send photos and videos" }).click();
    await sheet.getByRole("checkbox", { name: /Before photo.*Site/ }).check();
    await expect(sheet.getByRole("checkbox", { name: /E2E Donor/ })).not.toBeChecked();
    await expect(sheet.getByText("Already has 1 of these")).toBeVisible();
    await expect(sheet.getByRole("checkbox", { name: /Field supporter/ })).toBeChecked();
    await sheet.getByLabel("Message", { exact: true }).fill("e2e:limit");
    await sheet.getByRole("button", { name: "Review send" }).click();
    await confirm.getByRole("button", { name: "Send", exact: true }).click();
    await expect(card.getByText(/has reached its limit/)).toBeVisible({ timeout: 45_000 * PACE });
    await card.getByRole("button", { name: "Stop the rest" }).click();
    await confirm.getByRole("button", { name: "Stop the rest" }).click();
    await expect(card.getByText("Cancelled", { exact: true })).toBeVisible();
    expect(outbox()).toHaveLength(1);

    // The project now has an approved After photo and two allocations of 1,000.
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Edit project" });
    await edit.getByLabel("Estimated cost").fill("2000");
    await chooseOption(edit.getByRole("combobox", { name: "Status" }), "completed");
    await edit.getByRole("button", { name: "Open calendar" }).last().click();
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(edit).toBeHidden();
    const report = await bffPost(page, "/projects/" + id + "/completion-report", {});
    expect(report.status()).toBe(202);
    await page.reload();
    const sendReport = card.getByRole("button", { name: "Send completion report" });
    await expect(sendReport).toBeEnabled({ timeout: 45_000 * PACE });
    await sendReport.click();
    const reportSheet = page.getByRole("dialog", { name: "Send completion report" });
    await expect(reportSheet.getByText(/without other donors' names/)).toBeVisible();
    await reportSheet.getByRole("checkbox", { name: /Field supporter/ }).uncheck();
    // Only a confirmed failure offers a new send. The stand-in refuses this first attempt.
    const nextKey = () =>
      page
        .waitForRequest(
          (request) =>
            request.method() === "POST" && request.url().endsWith("/bff/projects/" + id + "/whatsapp"),
        )
        .then((request) => request.headers()["idempotency-key"]);
    await reportSheet.getByLabel("Message", { exact: true }).fill("e2e:failed");
    await reportSheet.getByRole("button", { name: "Review send" }).click();
    const firstKey = nextKey();
    await confirm.getByRole("button", { name: "Send", exact: true }).click();
    const failedKey = await firstKey;
    expect(failedKey).toBeTruthy();
    const again = card.getByRole("button", { name: "Send again to these 1" });
    await expect(again).toBeVisible({ timeout: 45_000 * PACE });
    await again.click();
    await expect(reportSheet.getByRole("checkbox", { name: /E2E Donor/ })).toBeChecked();
    await expect(reportSheet.getByRole("checkbox", { name: /Field supporter/ })).not.toBeChecked();
    expect(outbox()).toHaveLength(1);
    await reportSheet.getByLabel("Message", { exact: true }).fill("Report for {name}");
    await reportSheet.getByRole("button", { name: "Review send" }).click();
    const newKey = nextKey();
    await confirm.getByRole("button", { name: "Send", exact: true }).click();
    const sentKey = await newKey;
    expect(sentKey).toBeTruthy();
    expect(sentKey).not.toBe(failedKey);
    await expect(card.getByText("Sent", { exact: true })).toBeVisible({ timeout: 45_000 * PACE });
    expect(outbox()).toHaveLength(2);
    expect(outbox()[1]).toMatchObject({
      from: "Hope_club_ads",
      to: "923001110001",
      caption: "Report for E2E Donor",
      fileName: expect.stringMatching(/\.pdf$/),
      files: [{ type: "document", caption: null }],
    });
  } finally {
    page.setDefaultTimeout(0);
    if (size) await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: "light" });
  }
}
