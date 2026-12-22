"use client";

import { useRef, type ReactNode } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type Row,
  type RowData,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "@/lib/utils";
import { Skeleton, skeletonWidth } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    align?: "start" | "end";
    /** Extra classes for both the header and body cells (e.g. responsive hiding). */
    className?: string;
  }
}

/** Lists longer than this are windowed (docs/01-frontend.md §7). */
export const VIRTUALIZE_ABOVE = 100;
const ROW_HEIGHT = 53;

interface DataTableProps<T> {
  columns: ColumnDef<T>[];
  data: T[];
  getRowId: (row: T) => string;
  /** Optional pointer shortcut for a row that already contains a keyboard-accessible link. */
  onRowClick?: (row: T) => void;
  /** Accessible name of the table. */
  caption: string;
  empty?: ReactNode;
  virtualizeAbove?: number;
  /**
   * The rows are being fetched (first load, another page, or changed filters): the real header
   * stays and the body shows placeholder rows shaped like this grid's columns.
   */
  loading?: boolean;
  /** Placeholder rows while loading; defaults to the rows shown before, or 8. */
  skeletonRows?: number;
}

const DEFAULT_SKELETON_ROWS = 8;

export function DataTable<T>({
  columns,
  data,
  getRowId,
  onRowClick,
  caption,
  empty,
  virtualizeAbove = VIRTUALIZE_ABOVE,
  loading = false,
  skeletonRows,
}: DataTableProps<T>) {
  "use no memo"; // TanStack Table/Virtual return mutable instances the React Compiler cannot track.

  const scrollRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({ data, columns, getRowId, getCoreRowModel: getCoreRowModel() });
  const rows = table.getRowModel().rows;
  const virtualized = rows.length > virtualizeAbove;

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    enabled: virtualized,
  });

  if (loading) {
    const count = skeletonRows ?? (rows.length > 0 ? Math.min(rows.length, 20) : DEFAULT_SKELETON_ROWS);
    return (
      <TableContainer aria-busy="true">
        <span role="status" className="sr-only">
          Loading {caption}
        </span>
        <Table>
          <TableCaption>{caption}</TableCaption>
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => {
                  const meta = header.column.columnDef.meta;
                  return (
                    <TableHead key={header.id} className={cn(meta?.align === "end" && "text-end", meta?.className)}>
                      {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  );
                })}
              </tr>
            ))}
          </TableHeader>
          <TableBody aria-hidden="true">
            {Array.from({ length: count }, (_, r) => (
              <TableRow key={r} className="h-[53px] hover:bg-transparent">
                {table.getVisibleLeafColumns().map((column, c) => {
                  const meta = column.columnDef.meta;
                  // Narrow columns (row actions) get a button-sized block, the others a text bar.
                  const narrow = /\bw-(?:8|10|12|14|16)\b/.test(meta?.className ?? "");
                  return (
                    <TableCell key={column.id} className={cn(meta?.align === "end" && "text-end", meta?.className)}>
                      <Skeleton
                        className={cn(
                          "max-w-full",
                          narrow ? "size-8 rounded-input" : cn("h-4", skeletonWidth(r, c)),
                          meta?.align === "end" && "ms-auto",
                        )}
                      />
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    );
  }

  if (rows.length === 0 && empty) return <>{empty}</>;

  const virtualItems = virtualized ? virtualizer.getVirtualItems() : [];
  const paddingTop = virtualItems[0]?.start ?? 0;
  const lastItem = virtualItems[virtualItems.length - 1];
  const paddingBottom = lastItem ? virtualizer.getTotalSize() - lastItem.end : 0;
  const columnCount = table.getVisibleLeafColumns().length;

  const renderRow = (row: Row<T>, measure?: (el: HTMLTableRowElement | null) => void, index?: number) => (
    <TableRow key={row.id} ref={measure} data-index={index}
      className={onRowClick ? "cursor-pointer" : undefined}
      onClick={onRowClick && ((event) => {
        const target = event.target;
        if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
        if (event.defaultPrevented || target.closest("a,button,input,select,textarea,[role=button]")) return;
        if (!window.getSelection()?.toString()) onRowClick(row.original);
      })}>
      {row.getVisibleCells().map((cell) => {
        const meta = cell.column.columnDef.meta;
        return (
          <TableCell key={cell.id} className={cn(meta?.align === "end" && "text-end", meta?.className)}>
            {flexRender(cell.column.columnDef.cell, cell.getContext())}
          </TableCell>
        );
      })}
    </TableRow>
  );

  return (
    <TableContainer
      ref={scrollRef}
      className={cn(virtualized && "max-h-[70dvh] overflow-y-auto")}
      data-virtualized={virtualized || undefined}
      tabIndex={virtualized ? 0 : undefined}
      role={virtualized ? "region" : undefined}
      aria-label={virtualized ? caption : undefined}
    >
      <Table aria-rowcount={virtualized ? rows.length + 1 : undefined}>
        <TableCaption>{caption}</TableCaption>
        <TableHeader className={cn(virtualized && "sticky top-0 z-10 bg-muted")}>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => {
                const meta = header.column.columnDef.meta;
                return (
                  <TableHead key={header.id} className={cn(meta?.align === "end" && "text-end", meta?.className)}>
                    {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                );
              })}
            </tr>
          ))}
        </TableHeader>
        <TableBody>
          {virtualized ? (
            <>
              {paddingTop > 0 ? (
                <tr aria-hidden="true">
                  <td colSpan={columnCount} style={{ height: paddingTop }} />
                </tr>
              ) : null}
              {virtualItems.map((item) => {
                const row = rows[item.index];
                return row ? renderRow(row, virtualizer.measureElement, item.index) : null;
              })}
              {paddingBottom > 0 ? (
                <tr aria-hidden="true">
                  <td colSpan={columnCount} style={{ height: paddingBottom }} />
                </tr>
              ) : null}
            </>
          ) : (
            rows.map((row) => renderRow(row))
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
