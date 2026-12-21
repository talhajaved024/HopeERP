import type { Page } from "@playwright/test";

// Synthetic pixels only. The disposable API supplies its own image on Save.
export async function vendorImages(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 200;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "teal";
    ctx.fillRect(0, 0, 320, 200);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  const buffer = Buffer.from(data, "base64");
  const slots: string[] = [];
  await page.route("**/e2e-storage/**", async (route) => {
    if (route.request().method() === "PUT") {
      slots.push(new URL(route.request().url()).pathname.split("/").at(-2)!);
      await route.fulfill({ status: 200, body: "" });
    } else await route.fulfill({ status: 200, body: buffer, contentType: "image/png" });
  });
  return { slots, file: { name: "test.png", mimeType: "image/png", buffer } };
}
