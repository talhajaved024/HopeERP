import { expect, test } from "@playwright/test";
import { signIn } from "../e2e/helpers";

test("production controls use the document CSP and fetch the calendar on demand", async ({ page }) => {
  page.setDefaultTimeout(15_000);
  await signIn(page, "admin");
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/content security policy|violates.*directive/i.test(message.text())) violations.push(message.type());
  });
  await page.addInitScript(() =>
    document.addEventListener("securitypolicyviolation", (event) => {
      const log = document.documentElement.dataset;
      log.cspViolation =
        (log.cspViolation ?? "") +
        JSON.stringify([
          event.effectiveDirective,
          event.blockedURI.split("?")[0],
          event.sourceFile?.split("?")[0],
          event.lineNumber,
          event.columnNumber,
          log.phase ?? "loading",
        ]);
    }),
  );
  const response = await page.goto("/admin/audit");
  const policy = response?.headers()["content-security-policy"] ?? "";
  expect(/style-src 'self' 'nonce-[^']+';/.test(policy)).toBe(true);
  const table = page.getByRole("combobox", { name: "Filter by table" });
  await page.evaluate(() => {
    document.documentElement.dataset.phase = "select";
  });
  await table.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  // Check the actual stylesheet in the DOM without logging the document nonce.
  expect(
    await page.evaluate(() => {
      const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
      return (
        !!nonce &&
        Array.from(document.querySelectorAll("style")).some(
          (style) => style.textContent?.includes("data-radix-select-viewport") && style.nonce === nonce,
        )
      );
    }),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    document.documentElement.dataset.phase = "combo";
  });
  await page.getByRole("combobox", { name: "Filter by action" }).click();
  await expect(page.getByRole("option", { name: "All actions" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    document.documentElement.dataset.phase = "calendar";
  });
  const chunks: string[] = [];
  page.on("response", (response) => {
    if (response.request().resourceType() === "script") chunks.push(response.url());
  });
  await page.getByRole("button", { name: "Open calendar" }).first().click();
  await expect(page.getByRole("grid")).toBeVisible();
  expect(chunks.length).toBeGreaterThan(0);
  await page.getByLabel("Month", { exact: true }).click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("grid")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("grid")).toHaveCount(0);
  expect(violations).toEqual([]);
  expect(await page.locator("html").getAttribute("data-csp-violation")).toBeNull();
});
