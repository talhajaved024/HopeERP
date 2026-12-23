import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { MeResponse } from "@hope/shared";
import { SessionProvider } from "@/components/shell/session-context";
import { visiblePages } from "@/components/shell/nav";
import { OwnRecordsHint } from "./own-records-hint";

const session: MeResponse = {
  user: { id: "pm", email: "pm@example.org", fullName: "Sam", role: "project_manager", roleLabel: "Project manager", avatarUrl: null, mfa: true },
  permissions: ["donors:read"],
  dataScope: "role",
};

it("explains shared contacts, money, submissions and dashboard totals with the session label", () => {
  render(<SessionProvider session={session}>
    <p><OwnRecordsHint on="donors" /></p>
    <p><OwnRecordsHint on="money" /></p>
    <p><OwnRecordsHint on="submissions" /></p>
    <p><OwnRecordsHint on="dashboard" /></p>
  </SessionProvider>);
  expect(screen.getAllByText(/you or another project manager/)).toHaveLength(4);
  expect(screen.getByText(/Email and phone/)).toBeVisible();
  expect(screen.getByText(/Projects are for the whole club/)).toBeVisible();
});

it("keeps own records wording separate from full access", () => {
  const hint = (dataScope: MeResponse["dataScope"]) => (
    <SessionProvider session={{ ...session, dataScope }}><OwnRecordsHint on="money" /></SessionProvider>
  );
  const view = render(hint("own"));
  expect(view.container).toHaveTextContent("the donations you recorded");
  view.rerender(hint("all"));
  expect(view.container).toBeEmptyDOMElement();
});

it("an assistant can navigate to settings and operations without staff management", () => {
  const pages = visiblePages(["settings:manage", "vendors:manage", "audit:read", "announcements:manage"]);
  expect(pages.map(({ label }) => label)).toEqual(expect.arrayContaining(["Vendors", "Lookups", "Import", "Audit log", "Announcements"]));
  expect(pages.map(({ label }) => label)).not.toContain("Users");
  expect(visiblePages(["users:manage"]).map(({ label }) => label)).toEqual(["Dashboard", "Users"]);
});
