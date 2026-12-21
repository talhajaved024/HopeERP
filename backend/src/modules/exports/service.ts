import type { Response } from "express";
import ExcelJS from "exceljs";
import {
  donationListQuerySchema,
  donorListQuerySchema,
  paymentListQuerySchema,
  projectListQuerySchema,
  receiptListQuerySchema,
  type ExportFormat,
  type ExportResource,
  type Paginated,
  type Permission,
  type StatusKind,
} from "@hope/shared";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { getCatalog } from "../lookups/catalog";
import { listDonations } from "../donations/service";
import { listDonors } from "../donors/service";
import { listPayments } from "../payments/service";
import { listProjects } from "../projects/service";
import { listReceipts } from "../receipts/service";
import type { RecordScope } from "../access/scope";

const PAGE = 100;

type ColumnType = "text" | "money" | "number";

/** Names of codes, from the database (app.status_labels, app.payment_methods). */
interface ExportLabels {
  status: (kind: StatusKind, code: string) => string;
  method: (code: string) => string;
}

interface Column<Row> {
  header: string;
  type?: ColumnType;
  value: (row: Row, labels: ExportLabels) => string | number | null | undefined;
}

interface ExportDefinition<Row> {
  /** Needed on top of `exports:run`: exporting never shows more than the list screen does. */
  permission: Permission;
  columns: Column<Row>[];
  /** One page of the resource's own list query (keyset), so filters behave exactly as on screen. */
  /** Applied with the exporter's record scope, so an export never holds more than the screen. */
  page: (filters: Record<string, string>, cursor: string | null, scope: RecordScope) => Promise<Paginated<Row>>;
}

const define = <Row>(definition: ExportDefinition<Row>) => definition as ExportDefinition<unknown>;
const pageQuery = (filters: Record<string, string>, cursor: string | null) => ({
  ...filters,
  limit: PAGE,
  ...(cursor ? { cursor } : {}),
});

const DEFINITIONS: Record<ExportResource, ExportDefinition<unknown>> = {
  donors: define({
    permission: "donors:read",
    page: (f, c, scope) => listDonors(donorListQuerySchema.parse(pageQuery(f, c)), scope),
    columns: [
      { header: "Donor code", value: (r) => r.donorCode },
      { header: "Full name", value: (r) => r.fullName },
      { header: "Email", value: (r) => r.email },
      { header: "Phone", value: (r) => r.phone },
      { header: "City", value: (r) => r.city },
      { header: "Country", value: (r) => r.country },
      { header: "Notes", value: (r) => r.notes },
      { header: "Added", value: (r) => r.createdAt.slice(0, 10) },
    ],
  }),
  donations: define({
    permission: "donors:read",
    page: (f, c, scope) => listDonations(donationListQuerySchema.parse(pageQuery(f, c)), scope),
    columns: [
      { header: "Record No", value: (r) => String(r.recordNo) },
      { header: "Donation date", value: (r) => r.donationDate },
      { header: "Donor code", value: (r) => r.donorCode },
      { header: "Donor", value: (r) => r.donorName },
      { header: "Campaign", value: (r) => r.campaignName },
      { header: "Currency", value: (r) => r.currency },
      { header: "Amount", type: "money", value: (r) => r.amount },
      { header: "Paid", type: "money", value: (r) => r.amountPaid },
      { header: "Outstanding", type: "money", value: (r) => r.amountRemaining },
      { header: "Allocated", type: "money", value: (r) => r.amountAllocated },
      { header: "Status", value: (r, l) => l.status("payment_status", r.status) },
      { header: "Purpose", value: (r) => r.purpose },
      // The tracking sheet's columns.
      { header: "Project", value: (r) => r.projects.join("; ") },
      { header: "Given for", value: (r) => [r.projectNameLabel, r.projectTypeLabel].filter(Boolean).join(", ") },
      { header: "Payment mode", value: (r, l) => (r.paymentMode ? l.status("payment_mode", r.paymentMode) : null) },
      { header: "Beneficiary name", value: (r) => r.beneficiaryName },
      { header: "Source", value: (r) => r.sourceLabel },
      { header: "Reference code", value: (r) => r.referenceCode },
      { header: "Via HopeClub number", value: (r) => r.receivedVia },
      { header: "Receipt", value: (r) => r.receiptNo },
      { header: "Representative", value: (r) => r.recordedBy },
      { header: "Notes", value: (r) => r.notes },
    ],
  }),
  payments: define({
    permission: "donors:read",
    page: (f, c, scope) => listPayments(paymentListQuerySchema.parse(pageQuery(f, c)), scope),
    columns: [
      { header: "Payment date", value: (r) => r.paymentDate },
      { header: "Donor code", value: (r) => r.donorCode },
      { header: "Donor", value: (r) => r.donorName },
      { header: "Method", value: (r, l) => l.method(r.method) },
      { header: "Transaction reference", value: (r) => r.transactionRef },
      { header: "Currency", value: (r) => r.currency },
      { header: "Amount", type: "money", value: (r) => r.amount },
      { header: "Reversed", value: (r) => (r.isReversed ? "yes" : "no") },
    ],
  }),
  projects: define({
    permission: "projects:read",
    page: (f, c) => listProjects(projectListQuerySchema.parse(pageQuery(f, c))),
    columns: [
      { header: "Project code", value: (r) => r.projectCode },
      { header: "Title", value: (r) => r.title },
      { header: "Type", value: (r) => r.projectType },
      { header: "Status", value: (r, l) => l.status("project_status", r.status) },
      { header: "Progress %", type: "number", value: (r) => r.progressPct },
      { header: "Deployment area", value: (r) => r.deploymentArea },
      { header: "Representative", value: (r) => r.representative },
      { header: "Address", value: (r) => r.address },
      { header: "Latitude", type: "number", value: (r) => r.latitude },
      { header: "Longitude", type: "number", value: (r) => r.longitude },
      { header: "Currency", value: (r) => r.currency },
      { header: "Estimated cost", type: "money", value: (r) => r.estimatedCost },
      { header: "Allocated", type: "money", value: (r) => r.allocated },
      { header: "Funding gap", type: "money", value: (r) => r.fundingGap },
      { header: "Donors", type: "number", value: (r) => r.donorCount },
      { header: "Start date", value: (r) => r.startDate },
      { header: "Completion date", value: (r) => r.completionDate },
    ],
  }),
  receipts: define({
    permission: "receipts:issue",
    page: (f, c, scope) => listReceipts(receiptListQuerySchema.parse(pageQuery(f, c)), scope),
    columns: [
      { header: "Receipt no", value: (r) => r.receiptNo },
      { header: "Issued on", value: (r) => r.issuedOn },
      { header: "Donor code", value: (r) => r.donorCode },
      { header: "Donor", value: (r) => r.donorName },
      { header: "Currency", value: (r) => r.currency },
      { header: "Amount", type: "money", value: (r) => r.amount },
      { header: "Status", value: (r, l) => l.status("receipt_status", r.status) },
      { header: "Void reason", value: (r) => r.voidedReason },
    ],
  }),
};

export function exportPermission(resource: ExportResource): Permission {
  return DEFINITIONS[resource].permission;
}

/**
 * Spreadsheet programs run a cell that starts with = + - @ (or a tab / carriage return) as a
 * formula. Donor-entered text must never do that: such cells get a leading apostrophe (A05).
 */
export function neutralizeFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "number" ? String(value) : neutralizeFormula(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CONTENT_TYPES: Record<ExportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** The browser (or the portal relaying to it) went away: stop reading the list. Not a failure. */
export class ExportCancelled extends Error {
  constructor() {
    super("The export was cancelled by the client");
    this.name = "ExportCancelled";
  }
}

function write(res: Response, chunk: string): Promise<void> {
  // Respect back-pressure so a slow client never makes us buffer the whole export.
  if (res.write(chunk)) return Promise.resolve();
  return new Promise((resolve) => {
    // "close" as well: a client that left never drains, and the export must not wait for it.
    const done = () => {
      res.off("drain", done);
      res.off("close", done);
      resolve();
    };
    res.once("drain", done);
    res.once("close", done);
  });
}

/**
 * Streams the filtered list page by page (keyset), so memory stays flat however long it is.
 * The first page is read before any header is sent: invalid filters still get a proper 422.
 */
export async function streamExport(
  resource: ExportResource,
  format: ExportFormat,
  filters: Record<string, string>,
  actor: Actor & { id: string },
  scope: RecordScope,
  res: Response,
): Promise<void> {
  const definition = DEFINITIONS[resource];
  // Paging belongs to the export, not to the caller.
  const { limit: _limit, cursor: _cursor, ...listFilters } = filters;
  let page = await definition.page(listFilters, null, scope);
  const catalog = await getCatalog();
  const labels: ExportLabels = {
    status: (kind, code) => catalog.statuses[kind].find((s) => s.code === code)?.label ?? code,
    method: (code) => catalog.paymentMethods.find((m) => m.code === code)?.label ?? code,
  };

  const stamp = new Date().toISOString().slice(0, 10);
  res.status(200).set({
    "Content-Type": CONTENT_TYPES[format],
    "Content-Disposition": `attachment; filename="hope-${resource}-${stamp}.${format}"`,
    "Cache-Control": "private, no-store",
  });

  let rowCount = 0;
  const eachPage = async (onRow: (row: unknown) => void | Promise<void>) => {
    for (;;) {
      for (const row of page.data) {
        await onRow(row);
        rowCount += 1;
      }
      if (!page.nextCursor) return;
      // Nobody is reading any more: no further pages are fetched (security assessment SEC-007).
      if (res.destroyed) throw new ExportCancelled();
      page = await definition.page(listFilters, page.nextCursor, scope);
    }
  };

  // Recorded before the last byte goes out, so the audit entry exists by the time the
  // download completes: who exported what, and how much of it.
  // Inside an audit transaction, so an export made in an impersonation view also names the viewed user.
  const record = () =>
    withAuditTx(actor, (tx) =>
      audit(tx, {
        action: "EXPORT_RUN",
        actorId: actor.id,
        ip: actor.ip,
        data: { resource, format, rows: rowCount, filters: listFilters },
      }),
    );

  if (format === "csv") {
    // BOM so Excel reads UTF-8 names correctly.
    await write(res, `\uFEFF${definition.columns.map((c) => csvCell(c.header)).join(",")}\r\n`);
    await eachPage((row) => write(res, `${definition.columns.map((c) => csvCell(c.value(row, labels))).join(",")}\r\n`));
    await record();
    res.end();
  } else {
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true });
    const sheet = workbook.addWorksheet(resource);
    sheet.columns = definition.columns.map((c) => ({
      header: c.header,
      width: Math.max(12, c.header.length + 4),
      ...(c.type === "money" ? { style: { numFmt: "#,##0.00" } } : {}),
    }));
    await eachPage((row) => {
      sheet
        .addRow(
          definition.columns.map((c) => {
            const value = c.value(row, labels);
            if (value === null || value === undefined) return null;
            // numeric(14,2) has at most 14 significant digits, which a spreadsheet number holds exactly.
            if (c.type === "money" || c.type === "number") return Number(value);
            // Explicit text cells are never evaluated; the apostrophe rule still applies if the
            // sheet is later saved as CSV.
            return neutralizeFormula(String(value));
          }),
        )
        .commit();
    });
    sheet.commit();
    await record();
    await workbook.commit();
  }
}
