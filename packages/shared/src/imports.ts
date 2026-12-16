import { z } from "zod";
import { idSchema } from "./common";
import { IMPORT_MAX_ROWS, type ImportStatus } from "./constants";


/** POST /imports/spreadsheet?filename= — the body is the CSV itself (`text/csv`). */
export const importUploadQuerySchema = z.object({
  filename: z.string().trim().min(1).max(200).default("import.csv"),
});
export const importUploadBodySchema = z
  .string("Send the CSV file as the request body (Content-Type: text/csv)")
  .min(1, "The file is empty");

export interface ImportDonorCandidate {
  id: string;
  donorCode: string;
  fullName: string;
  email: string | null;
  /** pg_trgm similarity of the names, 0–1. */
  similarity: number;
}

/** A donor in the file whose name closely matches an existing donor: a person must decide. */
export interface ImportReview {
  key: string;
  name: string;
  email: string | null;
  rows: number;
  candidates: ImportDonorCandidate[];
}

/** The dry-run report (docs/03-database.md §9 step 4). Nothing has been written to `app` yet. */
export interface ImportReport {
  rows: number;
  valid: number;
  rejected: number;
  donorsToCreate: number;
  donorsToMerge: number;
  donorsToReview: number;
  donations: number;
  payments: number;
  /** Per currency; amounts are never added across currencies. */
  totals: { currency: string; pledged: string; paid: string }[];
  /** Cells that were dropped rather than rejecting the row (e.g. an unreadable phone number). */
  warnings: number;
  /** First 200 rejected rows. */
  rejectedRows: { rowNo: number; donorName: string | null; reason: string }[];
  reviews: ImportReview[];
}

/** What happened at commit. */
export interface ImportResult {
  donorsCreated: number;
  donorsMerged: number;
  donations: number;
  payments: number;
  rowsSkipped: number;
}

export interface ImportBatch {
  id: string;
  filename: string;
  status: ImportStatus;
  rowCount: number;
  report: ImportReport | null;
  result: ImportResult | null;
  error: string | null;
  createdAt: string;
  committedAt: string | null;
}

/** 202 response of the upload and commit endpoints. Poll GET /imports/:id. */
export interface ImportQueued {
  importId: string;
  jobId: string;
}

/**
 * POST /imports/:id/commit — one decision per review entry: use the existing donor
 * (`donorId` must be one of the candidates offered) or create a new one.
 */
export const importCommitSchema = z.object({
  resolutions: z
    .array(
      z.object({
        key: z.string().min(1).max(400),
        donorId: idSchema.nullable(),
      }),
    )
    .max(IMPORT_MAX_ROWS)
    .default([]),
});
export type ImportCommit = z.infer<typeof importCommitSchema>;
