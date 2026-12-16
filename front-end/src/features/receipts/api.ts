import { browserViewPrefix } from "@/lib/view-as";
import {
  type JobStatus,
  type Paginated,
  type Receipt,
  type ReceiptEmailQueued,
  type ReceiptIssued,
  type ReceiptStatus,
  type ReceiptWhatsappPreview,
  type ReceiptWhatsappSendInput,
  type ReceiptWhatsappSent,
} from "@hope/shared";
import { bffGet, bffPost } from "@/lib/bff-client";
import { isLookupCode, toQueryString } from "@/lib/utils";

export const RECEIPTS_PAGE_SIZE = 50;

export interface ReceiptFilters {
  status: ReceiptStatus | "";
  donationId: string;
}

/** Same normalisation on server and client, so the hydrated query key matches. */
export function normalizeReceiptFilters(
  input: Partial<Record<keyof ReceiptFilters, string>>,
): ReceiptFilters {
  const status = (input.status ?? "").trim();
  return {
    status: isLookupCode(status) ? (status as ReceiptStatus) : "",
    donationId: input.donationId ?? "",
  };
}

export const receiptKeys = {
  all: ["receipts"] as const,
  whatsapp: (id: string) => ["receipts", "whatsapp", id] as const,
  lists: () => ["receipts", "list"] as const,
  list: (filters: ReceiptFilters) => ["receipts", "list", filters] as const,
  /** One grid page: the filters and the page's cursor (empty on the first page). */
  page: (filters: ReceiptFilters, cursor: string | null) =>
    ["receipts", "list", filters, "page", cursor ?? ""] as const,
};

export const receiptPaths = {
  list: (filters: ReceiptFilters, cursor?: string | null, limit: number = RECEIPTS_PAGE_SIZE) =>
    `/receipts${toQueryString({ ...filters, limit, cursor })}`,
  detail: (id: string) => `/receipts/${encodeURIComponent(id)}`,
};

/** Browser URLs (through the portal's own /bff): the framed preview and the download redirect. */
export const receiptPreviewUrl = (id: string) =>
  `/bff${browserViewPrefix()}/receipts/${encodeURIComponent(id)}/preview`;
export const receiptDownloadUrl = (id: string) =>
  `/bff${browserViewPrefix()}/receipts/${encodeURIComponent(id)}/download`;

export const fetchReceipts = (
  filters: ReceiptFilters,
  cursor: string | null,
  signal?: AbortSignal,
  limit?: number,
) => bffGet<Paginated<Receipt>>(receiptPaths.list(filters, cursor, limit), signal);

export const fetchReceipt = (id: string) => bffGet<Receipt>(receiptPaths.detail(id));

export const issueReceipt = (body: { donationId: string; email: boolean }) =>
  bffPost<ReceiptIssued>("/receipts", body);

export const emailReceipt = (id: string) =>
  bffPost<ReceiptEmailQueued>(`${receiptPaths.detail(id)}/email`);

export const fetchWhatsappPreview = (id: string, signal: AbortSignal) =>
  bffGet<ReceiptWhatsappPreview>(`${receiptPaths.detail(id)}/whatsapp`, signal);

export const sendReceiptWhatsapp = (id: string, body: ReceiptWhatsappSendInput) =>
  bffPost<ReceiptWhatsappSent>(`${receiptPaths.detail(id)}/whatsapp`, body);

export const voidReceipt = (id: string, reason: string) =>
  bffPost<Receipt>(`${receiptPaths.detail(id)}/void`, { reason });

// ---------- Background jobs -------------------------------------------

export const fetchJob = (id: string) => bffGet<JobStatus>(`/jobs/${encodeURIComponent(id)}`);

const POLL_MS = 800;
const POLL_LIMIT_MS = 90_000;

/**
 * Polls `GET /jobs/:id` until the job completes. Rejects when it fails, or after 90 s — the
 * server keeps retrying in the background, so a timeout here is "still working", not "lost".
 */
export async function waitForJob(
  id: string,
  onProgress?: (job: JobStatus) => void,
): Promise<JobStatus> {
  const deadline = Date.now() + POLL_LIMIT_MS;
  for (;;) {
    const job = await fetchJob(id);
    onProgress?.(job);
    if (job.state === "completed") return job;
    if (job.state === "failed") throw new Error(job.error ?? "The job failed");
    if (Date.now() > deadline)
      throw new Error("This is taking longer than usual. It will finish in the background.");
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
