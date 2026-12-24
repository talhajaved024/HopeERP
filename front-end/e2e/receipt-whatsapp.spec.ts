import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { test } from "./test";
import { PACE, chooseOption, bffPost, signIn } from "./helpers";

test("finance sends an issued PDF from the ready toast and sees a limit on resend", async ({ page }) => {
  test.setTimeout(150_000 * PACE);
  await signIn(page, "finance");
  const fullName = "WhatsApp Receipt Donor";
  const donor = await bffPost(page, "/donors", { fullName, phone: "0300 7654321" });
  expect(donor.status()).toBe(201);
  const today = new Date().toISOString().slice(0, 10);
  const donation = await bffPost(
    page,
    "/donations",
    {
      donorId: (await donor.json()).id,
      donationDate: today,
      amount: "1250.00",
      payment: { method: "cash", amount: "1250.00", paymentDate: today },
    },
    { idempotencyKey: randomUUID() },
  );
  expect(donation.status()).toBe(201);

  await page.goto("/receipts?new=true");
  const issue = page.getByRole("dialog", { name: "Issue receipt" });
  await issue.getByRole("combobox").first().click();
  await page.getByPlaceholder("Search donors by name, code or full email").fill(fullName);
  await page.getByRole("option", { name: new RegExp(fullName) }).click();
  await chooseOption(issue.getByLabel("Donation", { exact: true }), (await donation.json()).id);
  await expect(issue.getByText("Receipt amount")).toBeVisible();
  const issued = page.waitForResponse(
    (res) => res.url().endsWith("/bff/receipts") && res.request().method() === "POST",
  );
  await issue.getByRole("button", { name: "Issue receipt" }).click();
  const { receiptId, receiptNo } = await (await issued).json();
  await expect(issue).toBeHidden();
  await page.getByRole("button", { name: "Send on WhatsApp", exact: true }).click({ timeout: 60_000 * PACE });

  const dialog = page.getByRole("dialog", { name: "Send receipt on WhatsApp" });
  const message = dialog.getByRole("textbox", { name: "Message" });
  await expect(dialog.getByText("+92 300 7654321")).toBeVisible();
  await expect(dialog.getByText(receiptNo + ".pdf")).toBeVisible();
  const sender = dialog.getByRole("combobox", { name: "Send from" });
  await expect(sender).toHaveAttribute("value", "Hope_club_ads");
  await sender.click();
  await expect(page.getByRole("option", { name: /E2E offline number.*not connected/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await chooseOption(sender, "HOPE_OPERATIONS");
  const caption = "Thank you for your support. Here is your receipt.";
  await message.fill(caption);
  const outgoing = page.waitForRequest(
    (req) => req.method() === "POST" && req.url().endsWith("/bff/receipts/" + receiptId + "/whatsapp"),
  );
  await dialog.getByRole("button", { name: "Send on WhatsApp" }).click();
  const { sendId, from } = (await outgoing).postDataJSON();
  expect(from).toBe("HOPE_OPERATIONS");
  await expect(dialog).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: receiptNo });
  await expect(row.getByText(/Sent on WhatsApp ·/)).toBeVisible();
  const outbox = () =>
    readFileSync("e2e/.auth/whatsapp-outbox.jsonl", "utf8")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  expect(outbox()).toEqual([
    expect.objectContaining({ from, to: "923007654321", caption, fileName: receiptNo + ".pdf", idempotencyKey: "hope-receipt-" + sendId }),
  ]);

  await row.getByRole("button", { name: "Actions for " + receiptNo }).click();
  await page.getByRole("menuitem", { name: "Send on WhatsApp again" }).click();
  await expect(dialog.getByText(/Sending again sends another message/)).toBeVisible();
  await expect(sender).toHaveAttribute("value", "Hope_club_ads");
  await message.fill("e2e:limit");
  await dialog.getByRole("button", { name: "Send on WhatsApp" }).click();
  await expect(dialog.getByText("Try again in 2 minutes.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Try again" })).toBeDisabled();
  await expect(message).toHaveValue("e2e:limit");
  expect(outbox()).toHaveLength(1);
});
