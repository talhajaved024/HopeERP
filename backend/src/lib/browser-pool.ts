import type { Browser } from "playwright";
import { logger } from "./logger";

/** Turns a complete HTML document into PDF bytes. */
export type PdfRenderer = (html: string) => Promise<Buffer>;

let browser: Promise<Browser> | undefined;

/** One headless Chromium per worker process, started on first use and restarted if it dies. */
function getBrowser(): Promise<Browser> {
  if (!browser) {
    const launching = import("playwright").then(({ chromium }) => chromium.launch({ headless: true }));
    browser = launching;
    launching
      .then((instance) =>
        instance.on("disconnected", () => {
          if (browser === launching) browser = undefined;
        }),
      )
      .catch(() => {
        if (browser === launching) browser = undefined;
      });
  }
  return browser;
}

/**
 * A fresh, isolated context per document with JavaScript off and EVERY network request aborted
 * (docs/02-backend.md §9): the HTML comes from our own escaped template with the logo inlined
 * as a data URI, so nothing legitimate needs the network.
 */
const chromiumRenderer: PdfRenderer = async (html) => {
  const instance = await getBrowser();
  const context = await instance.newContext({ javaScriptEnabled: false, offline: true });
  try {
    const page = await context.newPage();
    await page.route("**/*", (route) => route.abort());
    await page.setContent(html, { waitUntil: "load" });
    return await page.pdf({ format: "A4", printBackground: true });
  } finally {
    await context.close().catch((err: unknown) => logger.warn({ err }, "could not close PDF context"));
  }
};

let current: PdfRenderer = chromiumRenderer;

export function renderPdf(html: string): Promise<Buffer> {
  return current(html);
}

/** Swapped by tests that do not need a real browser. */
export function setPdfRenderer(renderer: PdfRenderer | null): void {
  current = renderer ?? chromiumRenderer;
}

export async function closeBrowser(): Promise<void> {
  const pending = browser;
  browser = undefined;
  if (pending) await pending.then((instance) => instance.close()).catch(() => undefined);
}
