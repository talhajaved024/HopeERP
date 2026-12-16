import { render, screen, within } from "@testing-library/react";
import type { ColumnDef } from "@tanstack/react-table";
import { describe, expect, it } from "vitest";
import { DataTable } from "@/components/data-table";
import {
  AllocationsPageSkeleton,
  DashboardPageSkeleton,
  DetailPageSkeleton,
  GridPageSkeleton,
} from "@/components/page-skeletons";
import {
  BarChartSkeleton,
  BoardSkeleton,
  NotificationListSkeleton,
  TableSkeleton,
  TimelineSkeleton,
} from "@/components/ui/skeleton";

interface Row {
  id: string;
  name: string;
}

const columns: ColumnDef<Row>[] = [
  { id: "name", header: "Name", cell: ({ row }) => row.original.name },
  { id: "amount", header: "Amount", meta: { align: "end" }, cell: () => "1.00" },
  { id: "actions", header: () => <span className="sr-only">Actions</span>, meta: { className: "w-12" }, cell: () => null },
];
const rows: Row[] = [
  { id: "1", name: "Ali Khan" },
  { id: "2", name: "Sara Malik" },
  { id: "3", name: "Omar Riaz" },
];

describe("DataTable while loading", () => {
  it("keeps the real column headers and shows placeholder rows instead of data", () => {
    render(<DataTable columns={columns} data={[]} getRowId={(r) => r.id} caption="Donors" loading empty={<p>No donors yet</p>} />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading Donors");
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Amount" })).toBeInTheDocument();
    // Never the "empty" message while the answer is unknown.
    expect(screen.queryByText("No donors yet")).not.toBeInTheDocument();
    // 8 placeholder rows, each with one cell per column; hidden from screen readers.
    const body = document.querySelector("tbody");
    expect(body).toHaveAttribute("aria-hidden", "true");
    expect(body?.querySelectorAll("tr")).toHaveLength(8);
    expect(body?.querySelectorAll("tr:first-child td")).toHaveLength(3);
  });

  it("shows as many placeholder rows as the page it replaces, and hides its stale rows", () => {
    render(<DataTable columns={columns} data={rows} getRowId={(r) => r.id} caption="Donors" loading />);

    expect(document.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(screen.queryByText("Ali Khan")).not.toBeInTheDocument();
  });

  it("shows the rows once loaded", () => {
    render(<DataTable columns={columns} data={rows} getRowId={(r) => r.id} caption="Donors" />);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("Sara Malik")).toBeInTheDocument();
  });
});

describe("placeholders", () => {
  it.each([
    ["table", <TableSkeleton key="t" rows={2} columns={3} label="payments" />, "Loading payments"],
    ["chart", <BarChartSkeleton key="c" />, "Loading chart"],
    ["notification list", <NotificationListSkeleton key="n" rows={2} />, "Loading notifications"],
    ["timeline", <TimelineSkeleton key="l" rows={2} />, "Loading timeline"],
    ["board", <BoardSkeleton key="b" />, "Loading project board"],
  ])("the %s placeholder is announced once, by name", (_name, element, label) => {
    render(element);
    expect(screen.getByRole("status", { name: label })).toBeInTheDocument();
  });

  it.each([
    ["list page", <GridPageSkeleton key="g" />],
    ["dashboard", <DashboardPageSkeleton key="d" />],
    ["record page", <DetailPageSkeleton key="r" second="timeline" />],
    ["allocations", <AllocationsPageSkeleton key="a" />],
  ])("the %s placeholder renders", (_name, element) => {
    const { container } = render(element);
    expect(container.querySelectorAll(".skeleton-shimmer").length).toBeGreaterThan(10);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
  });
});
