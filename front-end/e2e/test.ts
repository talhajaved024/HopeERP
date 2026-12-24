import { test as base } from "@playwright/test";

/**
 * Runs in every page before its own scripts: nothing can be clicked until React has taken over the server's HTML.
 * Until then a button does nothing, and a test clicks only once. (A person would click again.) Playwright waits by
 * itself while a target can't receive clicks. The page's own HTML is not touched, so hydration sees no difference.
 */
function waitForReact() {
  if (window !== window.top) return;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("body, body * { pointer-events: none !important }");
  document.adoptedStyleSheets.push(sheet);
  const controls = "a[href], button, input, select, textarea, form";
  const ready = () =>
    document.readyState !== "loading" &&
    [...document.querySelectorAll(controls)].every((el) => Object.keys(el).some((key) => key.startsWith("__reactProps$")));
  const started = Date.now();
  const timer = setInterval(() => {
    // A page that is not ours has no React: never wait for ever.
    if (!ready() && Date.now() - started < 20_000) return;
    clearInterval(timer);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== sheet);
  }, 25);
}

/** Use this `test` in every spec: pages from browser.newContext() are guarded too, not only the `page` fixture. */
export const test = base.extend<object, object>({
  browser: [
    async ({ browser }, use) => {
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await newContext(options);
        await context.addInitScript(waitForReact);
        return context;
      };
      await use(browser);
    },
    { scope: "worker" },
  ],
});
