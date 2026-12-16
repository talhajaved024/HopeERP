import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AppError from "@/app/error";
import { lazyOnOpen } from "@/lib/lazy-on-open";
import { UpdateBanner, UpdateProvider, chunkFallback } from "./app-update";

const text = "HOPE Club ERP was updated.";
const reload = vi.fn();
const fetch = vi.fn();

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "a");
  vi.stubGlobal("fetch", fetch);
  fetch.mockReset();
  reload.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function show() {
  return render(
    <UpdateProvider>
      <UpdateBanner onReload={reload} />
      <input aria-label="Draft" />
    </UpdateProvider>,
  );
}
async function check() {
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
}
it("offers a polite, keyboard-accessible reload without disturbing the draft", async () => {
  fetch.mockResolvedValueOnce(Response.json({ version: "a" })).mockResolvedValueOnce(Response.json({ version: "b" }));
  const user = userEvent.setup({ delay: null });
  show();
  const draft = screen.getByLabelText("Draft");
  await user.type(draft, "Unfinished");
  expect(screen.queryByText(text)).toBeNull();
  await check();
  expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
  expect(screen.getByRole("status")).toHaveTextContent("You stay signed in");
  expect(draft).toHaveFocus();
  expect(draft).toHaveValue("Unfinished");
  expect(reload).not.toHaveBeenCalled();
  await user.tab({ shift: true });
  expect(screen.getByRole("button", { name: "Reload" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(reload).toHaveBeenCalledOnce();
});
it("dismisses only the current release, including across a remounted banner", async () => {
  let build = "b";
  fetch.mockImplementation(async () => Response.json({ version: build }));
  const view = show();
  await screen.findByText(text);
  fireEvent.click(screen.getByRole("button", { name: "Later" }));
  view.rerender(
    <UpdateProvider>
      <UpdateBanner key="changed-shell" />
    </UpdateProvider>,
  );
  await check();
  expect(screen.queryByText(text)).toBeNull();
  build = "a";
  await check();
  build = "b";
  await check();
  expect(screen.queryByText(text)).toBeNull();
  build = "c";
  await check();
  expect(screen.getByText(text)).toBeVisible();
  expect(reload).not.toHaveBeenCalled();
});
it("stays quiet for the running build, deployment failures and malformed responses, and recovers", async () => {
  fetch
    .mockResolvedValueOnce(Response.json({ version: "a" }))
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(Response.json({ version: "b" }, { status: 503 }))
    .mockResolvedValueOnce(new Response("<html>"))
    .mockResolvedValueOnce(Response.json({ version: 12 }))
    .mockResolvedValueOnce(Response.json({ version: " " }))
    .mockResolvedValueOnce(Response.json({ version: "dev" }))
    .mockResolvedValueOnce(Response.json({ version: "b" }));
  show();
  for (let i = 0; i < 6; i++) {
    await check();
    expect(screen.queryByText(text)).toBeNull();
  }
  await check();
  expect(screen.getByText(text)).toBeVisible();
});
it.each(["dev", undefined])("does not monitor a development build (%s)", async (version) => {
  vi.stubEnv("NEXT_PUBLIC_APP_VERSION", version);
  show();
  await check();
  fireEvent(window, new ErrorEvent("error", { message: "Loading chunk 42 failed." }));
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText(text)).toBeNull();
  expect(() => chunkFallback(new Error("Loading chunk 42 failed."))).toThrow();
});
it("keeps the current screen mounted when a lazy form chunk is unavailable", async () => {
  fetch.mockResolvedValueOnce(Response.json({ version: "a" }));
  const MissingForm = lazyOnOpen<{ open: boolean }>(
    async () => {
      throw new TypeError("Load failed");
    },
    (props) => props.open,
  );
  render(
    <UpdateProvider>
      <UpdateBanner onReload={reload} />
      <p>Current screen</p>
      <MissingForm open />
    </UpdateProvider>,
  );
  expect(await screen.findByText(text)).toBeVisible();
  expect(screen.getByText("Current screen")).toBeVisible();
  expect(reload).not.toHaveBeenCalled();
});
it("catches rejected chunk imports and associates Later with the next confirmed build", async () => {
  fetch
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ version: "b" }))
    .mockResolvedValueOnce(Response.json({ version: "c" }));
  show();
  fireEvent(window, Object.assign(new Event("unhandledrejection"), { reason: new Error("Loading chunk 43 failed.") }));
  expect(screen.getByText(text)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Later" }));
  await check();
  expect(screen.queryByText(text)).toBeNull();
  await check();
  expect(screen.getByText(text)).toBeVisible();
});

it("replaces the route error screen only for missing chunks", async () => {
  fetch.mockRejectedValueOnce(new Error("offline"));
  const reset = vi.fn();
  const view = render(
    <UpdateProvider>
      <AppError error={new Error("Unexpected render bug")} reset={reset} />
    </UpdateProvider>,
  );
  expect(screen.getByText("Something went wrong")).toBeVisible();
  expect(screen.queryByText(text)).toBeNull();
  view.rerender(
    <UpdateProvider>
      <AppError error={new Error("Loading chunk 42 failed.")} reset={reset} />
    </UpdateProvider>,
  );
  expect(await screen.findByText(text)).toBeVisible();
  expect(screen.queryByText("Something went wrong")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(reset).toHaveBeenCalledOnce();
});
