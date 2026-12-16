import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ToneBadge } from "./status-badge";
import { Table, TableHead, TableHeader, TableRow } from "./table";

// Guard the semantic styles after class merging. Playwright checks the rendered colours with axe.
it("retains the stronger foreground on aligned table headers", () => {
  render(
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="text-end">Amount</TableHead>
        </TableRow>
      </TableHeader>
    </Table>,
  );
  expect(screen.getByRole("columnheader", { name: "Amount" })).toHaveClass("text-end", "text-fg/75");
});

it("keeps the warning foreground mix and text size on a partial payment badge", () => {
  render(<ToneBadge label="Partial" tone="warning" />);
  expect(screen.getByText("Partial")).toHaveClass(
    "tone-warning",
    "text-xs",
    "text-[color:color-mix(in_oklab,var(--tone)_50%,var(--text))]",
  );
});
