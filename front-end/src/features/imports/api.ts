import { browserViewPrefix } from "@/lib/view-as";
import {
  CSRF_HEADER,
  IMPORT_COLUMNS,
  IMPORT_MAX_BYTES,
  type ImportBatch,
  type ImportQueued,
  type ImportStatus,
} from "@hope/shared";
import { bffGet, bffPost, redirectToLogin, refreshSession } from "@/lib/bff-client";
import { getCsrfToken } from "@/lib/csrf";
import { ApiError, networkProblem, readErrorResponse } from "@/lib/problem";
import { toQueryString } from "@/lib/utils";

export const importKeys = {
  all: ["imports"] as const,
  list: () => ["imports", "list"] as const,
  detail: (id: string) => ["imports", "detail", id] as const,
};

/** The server is still working on these; the screen keeps polling. */
export const IN_PROGRESS: readonly ImportStatus[] = ["uploaded", "analysing", "committing"];

export const fetchImports = (signal?: AbortSignal) =>
  bffGet<{ data: ImportBatch[] }>("/imports", signal);

export const fetchImport = (id: string, signal?: AbortSignal) =>
  bffGet<ImportBatch>(`/imports/${encodeURIComponent(id)}`, signal);

export const commitImport = (id: string, resolutions: { key: string; donorId: string | null }[]) =>
  bffPost<ImportQueued>(`/imports/${encodeURIComponent(id)}/commit`, { resolutions });

function sendCsv(file: File): Promise<Response> {
  const headers = new Headers({ "content-type": "text/csv" });
  const csrf = getCsrfToken();
  if (csrf) headers.set(CSRF_HEADER, csrf);
  return fetch(
    `/bff${browserViewPrefix()}/imports/spreadsheet${toQueryString({ filename: file.name })}`,
    {
      method: "POST",
      headers,
      body: file,
      credentials: "same-origin",
      cache: "no-store",
    },
  );
}

/** Sends the CSV file itself as the request body (it is not JSON, so not through `bffPost`). */
export async function uploadSpreadsheet(file: File): Promise<ImportQueued> {
  if (file.size > IMPORT_MAX_BYTES)
    throw new Error("The file is larger than 5 MB. Split it into parts.");
  let response: Response;
  try {
    response = await sendCsv(file);
    if (response.status === 401 && (await refreshSession())) response = await sendCsv(file);
  } catch {
    throw new ApiError(networkProblem());
  }
  if (response.status === 401) redirectToLogin();
  if (!response.ok) throw await readErrorResponse(response);
  return (await response.json()) as ImportQueued;
}

/** A starter file with the expected header row and one example line. */
export function templateCsv(): string {
  const example: Record<string, string> = {
    donor_name: "Ali Khan",
    email: "ali@example.org",
    phone: "0300 1234567",
    city: "Lahore",
    country: "Pakistan",
    donation_date: "03/08/2026",
    amount: "100000",
    currency: "PKR",
    purpose: "Winter relief",
    payment_method: "Bank transfer",
    payment_amount: "40000",
    payment_date: "04/08/2026",
    transaction_ref: "FT26215XK4P9",
  };
  const header = IMPORT_COLUMNS.map((c) => c.label).join(",");
  return `${header}\r\n${IMPORT_COLUMNS.map((c) => example[c.key] ?? "").join(",")}\r\n`;
}
